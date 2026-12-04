import { randomUUID } from "node:crypto";
import { Router } from "express";
import type { EntityManager } from "typeorm";
import type { AppContext } from "../app-context.js";
import {
  AbsenceRecord,
  Classroom,
  ExceptionalClosure,
  HolidayPeriod,
  Instrument,
  LessonPattern,
  OpeningHours,
  RecoveryLesson,
  SchoolYearSettings,
  Student,
  Teacher,
} from "../database/entities.js";
import { AppError } from "../domain/errors.js";
import { createClosureDebtForPattern } from "../domain/closure-service.js";
import { formatTime, parseDate, parseTime, datesBetween, weekday } from "../domain/time.js";
import { requireAdmin, validateBody } from "../http/middleware.js";
import { assertDateAvailable, assertPatternValid, occupiedOnDate, type PatternInput } from "./service.js";
import { validatePayload } from "../validation/schemas.js";

function revisionFromRequest(request: { header(name: string): string | undefined }): number {
  const raw = request.header("if-match");
  const match = raw ? /^"([1-9]\d*)"$/.exec(raw) : null;
  if (!match) throw new AppError(428, "PRECONDITION_FAILED", "Send the current revision in the If-Match header.");
  const revision = Number(match[1]);
  if (!Number.isSafeInteger(revision) || revision < 1) throw new AppError(400, "VALIDATION_ERROR", "If-Match must be positive.");
  return revision;
}

function patternInput(body: Record<string, unknown>): PatternInput {
  return {
    weekday: body.weekday as number,
    startMinute: parseTime(body.startTime as string),
    endMinute: parseTime(body.endTime as string),
    studentId: body.studentId as string,
    teacherId: body.teacherId as string,
    instrumentId: body.instrumentId as string,
    classroomId: body.classroomId as string,
  };
}

function findFreeWindows(
  openMinute: number,
  closeMinute: number,
  durationMinutes: number,
  occupied: { startMinute: number; endMinute: number }[],
): { earliestStart: string; latestStart: string }[] {
  const blocked = occupied
    .map((item) => ({
      start: Math.max(openMinute, item.startMinute - 6),
      end: Math.min(closeMinute, item.endMinute + 6),
    }))
    .filter((item) => item.start < item.end)
    .sort((left, right) => left.start - right.start);
  const merged: { start: number; end: number }[] = [];
  for (const item of blocked) {
    const last = merged.at(-1);
    if (last && item.start <= last.end) last.end = Math.max(last.end, item.end);
    else merged.push({ ...item });
  }
  const windows: { earliestStart: string; latestStart: string }[] = [];
  let cursor = openMinute;
  for (const block of [...merged, { start: closeMinute, end: closeMinute }]) {
    const latestStart = block.start - durationMinutes;
    if (cursor <= latestStart) {
      windows.push({ earliestStart: formatTime(cursor), latestStart: formatTime(latestStart) });
    }
    cursor = Math.max(cursor, block.end);
  }
  return windows;
}

async function createClosureDebtForMatchingDates(
  manager: EntityManager,
  pattern: LessonPattern,
): Promise<void> {
  const settings = await manager.getRepository(SchoolYearSettings).findOneBy({ id: 1 });
  if (!settings) throw new AppError(503, "SERVICE_UNAVAILABLE", "Academic-year settings are not initialized.");
  const closures = await manager.getRepository(ExceptionalClosure).find();
  for (const closure of closures) {
    if (closure.date >= settings.startDate && closure.date <= settings.endDate && weekday(closure.date) === pattern.weekday) {
      await createClosureDebtForPattern(manager, pattern, closure.date);
    }
  }
}

export function schedulingRouter(context: AppContext): Router {
  const router = Router();
  const admin = requireAdmin(context.auth, context.config);

  router.get("/lesson-patterns", admin, async (_request, response) => {
    const includeArchived = _request.query.includeArchived === "true";
    const patterns = await context.getYearDataSource().getRepository(LessonPattern).find({
      where: includeArchived ? {} : { status: "active" },
      order: { weekday: "ASC", startMinute: "ASC" },
    });
    response.json(patterns.map((pattern) => ({
      ...pattern,
      startTime: formatTime(pattern.startMinute),
      endTime: formatTime(pattern.endMinute),
    })));
  });

  router.get("/lesson-patterns/:id/occurrences", admin, async (request, response) => {
    const startDate = typeof request.query.startDate === "string" ? request.query.startDate : "";
    const endDate = typeof request.query.endDate === "string" ? request.query.endDate : "";
    validatePayload("occurrenceRange", { startDate, endDate });
    const days = datesBetween(startDate, endDate);
    if (days.length > 366) throw new AppError(400, "VALIDATION_ERROR", "Occurrence range must not exceed 366 days.");
    const dataSource = context.getYearDataSource();
    const pattern = await dataSource.getRepository(LessonPattern).findOneBy({ id: String(request.params.id), status: "active" });
    if (!pattern) throw new AppError(404, "NOT_FOUND", "Lesson pattern was not found.");
    const settings = await dataSource.getRepository(SchoolYearSettings).findOneBy({ id: 1 });
    if (!settings) throw new AppError(503, "SERVICE_UNAVAILABLE", "Academic-year settings are not initialized.");
    const [holidays, closures, absences] = await Promise.all([
      dataSource.getRepository(HolidayPeriod).find(),
      dataSource.getRepository(ExceptionalClosure).find(),
      dataSource.getRepository(AbsenceRecord).findBy({ lessonPatternId: pattern.id, status: "active" }),
    ]);
    const absenceDates = new Set(absences.map((absence) => absence.date));
    const results = days.filter((date) =>
      date >= settings.startDate
      && date <= settings.endDate
      && weekday(date) === pattern.weekday
      && !absenceDates.has(date)
      && !closures.some((closure) => closure.date === date)
      && !holidays.some((holiday) => holiday.startDate <= date && holiday.endDate >= date),
    ).map((date) => ({
      date,
      lessonPatternId: pattern.id,
      startTime: formatTime(pattern.startMinute),
      endTime: formatTime(pattern.endMinute),
      studentId: pattern.studentId,
      teacherId: pattern.teacherId,
      instrumentId: pattern.instrumentId,
      classroomId: pattern.classroomId,
    }));
    response.json(results);
  });

  router.post("/lesson-patterns", admin, validateBody("patternCreate"), async (request, response) => {
    const dataSource = context.getYearDataSource();
    const input = patternInput(request.body as Record<string, unknown>);
    const pattern = await dataSource.transaction(async (manager) => {
      await assertPatternValid(manager, input);
      const saved = await manager.getRepository(LessonPattern).save({
        ...input,
        id: randomUUID(),
        status: "active",
        revision: 1,
        createdAt: new Date(),
        updatedAt: new Date(),
      });
      await createClosureDebtForMatchingDates(manager, saved);
      return saved;
    });
    response.status(201).setHeader("ETag", '"1"').json({
      ...pattern,
      startTime: formatTime(pattern.startMinute),
      endTime: formatTime(pattern.endMinute),
    });
    context.realtime.broadcast({ type: "changed", resource: "lesson-patterns", id: pattern.id, revision: pattern.revision });
  });

  router.put("/lesson-patterns/:id", admin, validateBody("patternCreate"), async (request, response) => {
    const dataSource = context.getYearDataSource();
    const id = String(request.params.id);
    const revision = revisionFromRequest(request);
    const input = patternInput(request.body as Record<string, unknown>);
    const pattern = await dataSource.transaction(async (manager) => {
      const repository = manager.getRepository(LessonPattern);
      const current = await repository.findOneBy({ id, status: "active" });
      if (!current) throw new AppError(404, "NOT_FOUND", "Lesson pattern was not found.");
      if (current.revision !== revision) throw new AppError(412, "PRECONDITION_FAILED", "Lesson pattern changed; refresh and retry.");
      if (await manager.getRepository(AbsenceRecord).countBy({ lessonPatternId: id })) {
        throw new AppError(409, "CONFLICT", "A lesson with absence history cannot be changed; create another timetable entry instead.");
      }
      await assertPatternValid(manager, input, id);
      Object.assign(current, input);
      current.revision += 1;
      current.updatedAt = new Date();
      const saved = await repository.save(current);
      await createClosureDebtForMatchingDates(manager, saved);
      return saved;
    });
    response.setHeader("ETag", `"${pattern.revision}"`).json({
      ...pattern,
      startTime: formatTime(pattern.startMinute),
      endTime: formatTime(pattern.endMinute),
    });
    context.realtime.broadcast({ type: "changed", resource: "lesson-patterns", id, revision: pattern.revision });
  });

  router.delete("/lesson-patterns/:id", admin, async (request, response) => {
    const id = String(request.params.id);
    const revision = revisionFromRequest(request);
    const dataSource = context.getYearDataSource();
    const result = await dataSource.transaction(async (manager) => {
      const repository = manager.getRepository(LessonPattern);
      const current = await repository.findOneBy({ id });
      if (!current) throw new AppError(404, "NOT_FOUND", "Lesson pattern was not found.");
      if (current.revision !== revision) throw new AppError(412, "PRECONDITION_FAILED", "Lesson pattern changed; refresh and retry.");
      const hasHistory = await manager.getRepository(AbsenceRecord).countBy({ lessonPatternId: id });
      if (current.status === "active" && hasHistory) {
        current.status = "archived";
        current.revision += 1;
        await repository.save(current);
        return { archived: true, revision: current.revision };
      }
      if (current.status === "archived" && hasHistory) {
        const activeAbsences = await manager.getRepository(AbsenceRecord).countBy({
          lessonPatternId: id,
          status: "active",
        });
        if (activeAbsences > 0) {
          throw new AppError(409, "CONFLICT", "Reverse all absence records before permanently removing this archived lesson.");
        }
        const ids = (await manager.getRepository(AbsenceRecord).findBy({ lessonPatternId: id })).map(({ id: absenceId }) => absenceId);
        for (const absenceId of ids) {
          await manager.getRepository(RecoveryLesson).delete({ absenceRecordId: absenceId });
        }
        await manager.getRepository(AbsenceRecord).delete({ lessonPatternId: id });
      }
      await repository.delete({ id, revision });
      return { archived: false, revision };
    });
    response.status(204).end();
    context.realtime.broadcast({
      type: "changed",
      resource: "lesson-patterns",
      id,
      revision: result.revision,
    });
  });

  router.put("/timetable/quick-edit", admin, validateBody("quickEdit"), async (request, response) => {
    const repository = context.getYearDataSource().getRepository(SchoolYearSettings);
    const settings = await repository.findOneBy({ id: 1 });
    if (!settings) throw new AppError(503, "SERVICE_UNAVAILABLE", "Academic-year settings are not initialized.");
    if (settings.revision !== revisionFromRequest(request)) throw new AppError(412, "PRECONDITION_FAILED", "Settings changed; refresh and retry.");
    if (settings.timetableCompleted) throw new AppError(409, "CONFLICT", "The timetable has been marked complete.");
    settings.timetableQuickEdit = (request.body as { enabled: boolean }).enabled;
    settings.revision += 1;
    await repository.save(settings);
    response.setHeader("ETag", `"${settings.revision}"`).json({
      enabled: settings.timetableQuickEdit,
      revision: settings.revision,
    });
    context.realtime.broadcast({ type: "changed", resource: "timetable-quick-edit", revision: settings.revision });
  });

  router.get("/availability", admin, async (request, response) => {
    const raw = {
      date: typeof request.query.date === "string" ? request.query.date : "",
      studentId: typeof request.query.studentId === "string" ? request.query.studentId : "",
      teacherId: typeof request.query.teacherId === "string" ? request.query.teacherId : "",
      instrumentId: typeof request.query.instrumentId === "string" ? request.query.instrumentId : "",
      durationMinutes: Number(request.query.durationMinutes),
    };
    validatePayload("availabilityQuery", raw);
    parseDate(raw.date);
    const dataSource = context.getYearDataSource();
    const hours = await assertDateAvailable(dataSource.manager, raw.date);
    const [student, teacher, instrument, rooms, usualPatterns] = await Promise.all([
      dataSource.getRepository(Student).findOneBy({ id: raw.studentId }),
      dataSource.getRepository(Teacher).findOneBy({ id: raw.teacherId }),
      dataSource.getRepository(Instrument).findOneBy({ id: raw.instrumentId }),
      dataSource.getRepository(Classroom).find(),
      dataSource.getRepository(LessonPattern).findBy({ studentId: raw.studentId, status: "active" }),
    ]);
    if (!student || !teacher || !instrument) throw new AppError(400, "VALIDATION_ERROR", "Student, teacher, and instrument must exist.");
    if (student.instrumentId && student.instrumentId !== instrument.id) {
      throw new AppError(409, "CONFLICT", "Instrument must match the student's instrument.");
    }
    const usualDuration = usualPatterns.length
      ? Math.min(...usualPatterns.map((pattern) => pattern.endMinute - pattern.startMinute))
      : 0;
    if (raw.durationMinutes < usualDuration) {
      throw new AppError(400, "VALIDATION_ERROR", "Recovery duration cannot be shorter than the student's usual lesson.");
    }
    const compatibleRooms = rooms.filter((room) =>
      (!instrument.noisy || room.isInsulated) && (!instrument.needsPiano || room.hasPiano),
    );
    const slots = [];
    for (const room of compatibleRooms) {
      const occupied = await occupiedOnDate(dataSource.manager, raw.date, student.id, teacher.id, room.id);
      slots.push(...findFreeWindows(hours.openMinute, hours.closeMinute, raw.durationMinutes, occupied)
        .map((window) => ({ classroomId: room.id, ...window })));
    }
    response.json({ date: raw.date, durationMinutes: raw.durationMinutes, slots });
  });

  router.get("/availability/weekly", admin, async (request, response) => {
    const raw = {
      studentId: typeof request.query.studentId === "string" ? request.query.studentId : "",
      teacherId: typeof request.query.teacherId === "string" ? request.query.teacherId : "",
      instrumentId: typeof request.query.instrumentId === "string" ? request.query.instrumentId : "",
      durationMinutes: Number(request.query.durationMinutes),
    };
    validatePayload("weeklyAvailabilityQuery", raw);
    const dataSource = context.getYearDataSource();
    const [student, teacher, instrument, rooms, hours, patterns] = await Promise.all([
      dataSource.getRepository(Student).findOneBy({ id: raw.studentId }),
      dataSource.getRepository(Teacher).findOneBy({ id: raw.teacherId }),
      dataSource.getRepository(Instrument).findOneBy({ id: raw.instrumentId }),
      dataSource.getRepository(Classroom).find(),
      dataSource.getRepository(OpeningHours).find(),
      dataSource.getRepository(LessonPattern).findBy({ status: "active" }),
    ]);
    if (!student || !teacher || !instrument) {
      throw new AppError(400, "VALIDATION_ERROR", "Student, teacher, and instrument must exist.");
    }
    if (student.instrumentId !== instrument.id) {
      throw new AppError(409, "CONFLICT", "Instrument must match the student's instrument.");
    }
    const compatibleRooms = rooms.filter((room) =>
      (!instrument.noisy || room.isInsulated) && (!instrument.needsPiano || room.hasPiano),
    );
    const slots = [];
    for (const opening of hours) {
      for (const room of compatibleRooms) {
        const occupied = patterns.filter((pattern) =>
          pattern.weekday === opening.weekday
          && (pattern.studentId === student.id
            || pattern.teacherId === teacher.id
            || pattern.classroomId === room.id),
        );
        slots.push(...findFreeWindows(
          opening.openMinute,
          opening.closeMinute,
          raw.durationMinutes,
          occupied.map((item) => ({ startMinute: item.startMinute, endMinute: item.endMinute })),
        ).map((window) => ({ weekday: opening.weekday, classroomId: room.id, ...window })));
      }
    }
    slots.sort((left, right) =>
      left.weekday - right.weekday
      || left.earliestStart.localeCompare(right.earliestStart)
      || left.classroomId.localeCompare(right.classroomId),
    );
    response.json({ durationMinutes: raw.durationMinutes, slots });
  });

  return router;
}
