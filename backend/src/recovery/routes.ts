import { randomUUID } from "node:crypto";
import { Router } from "express";
import type { EntityManager } from "typeorm";
import type { AppContext } from "../app-context.js";
import {
  AbsenceRecord,
  Classroom,
  Instrument,
  LessonPattern,
  RecoveryLesson,
  Student,
  Teacher,
} from "../database/entities.js";
import { AppError } from "../domain/errors.js";
import { intervalsConflict, parseDate, parseTime, weekday } from "../domain/time.js";
import { reverseAbsence } from "../domain/recovery-accounting.js";
import { requireAdmin, validateBody } from "../http/middleware.js";
import { assertDateAvailable, occupiedOnDate } from "../scheduling/service.js";

function revisionFromRequest(request: { header(name: string): string | undefined }): number {
  const raw = request.header("if-match");
  const match = raw ? /^"([1-9]\d*)"$/.exec(raw) : null;
  if (!match) throw new AppError(428, "PRECONDITION_FAILED", "Send the current revision in the If-Match header.");
  const revision = Number(match[1]);
  if (!Number.isSafeInteger(revision) || revision < 1) throw new AppError(400, "VALIDATION_ERROR", "If-Match must be positive.");
  return revision;
}

async function ensureRecoverySlot(
  manager: EntityManager,
  values: {
    date: string;
    startMinute: number;
    endMinute: number;
    studentId: string;
    teacherId: string;
    classroomId: string;
  },
  ignoredRecoveryId?: string,
): Promise<void> {
  const hours = await assertDateAvailable(manager, values.date);
  if (values.startMinute < hours.openMinute || values.endMinute > hours.closeMinute || values.endMinute <= values.startMinute) {
    throw new AppError(409, "CONFLICT", "Recovery must fit inside the school's opening hours.");
  }
  const overlaps = await occupiedOnDate(manager, values.date, values.studentId, values.teacherId, values.classroomId);
  for (const interval of overlaps) {
    if (interval.sourceId === ignoredRecoveryId) continue;
    if (intervalsConflict(values.startMinute, values.endMinute, interval.startMinute, interval.endMinute)) {
      throw new AppError(409, "CONFLICT", "The selected recovery time conflicts with another lesson or violates the six-minute break.", {
        conflictingRecordId: interval.sourceId,
      });
    }
  }
}

async function minimumRecoveryDuration(manager: EntityManager, absence: AbsenceRecord): Promise<number> {
  if (absence.lessonPatternId) {
    const pattern = await manager.getRepository(LessonPattern).findOneBy({ id: absence.lessonPatternId });
    if (!pattern) throw new AppError(409, "CONFLICT", "The source lesson is no longer available.");
    return pattern.endMinute - pattern.startMinute;
  }
  const patterns = await manager.getRepository(LessonPattern).findBy({
    studentId: absence.studentId,
    status: "active",
  });
  if (!patterns.length) {
    throw new AppError(409, "CONFLICT", "A carried debt needs an active lesson pattern to determine the student's usual lesson duration.");
  }
  return Math.min(...patterns.map((pattern) => pattern.endMinute - pattern.startMinute));
}

async function reserveCredit(
  manager: EntityManager,
  absence: AbsenceRecord,
  durationMinutes: number,
  ignoredRecoveryId?: string,
): Promise<number> {
  const repository = manager.getRepository(RecoveryLesson);
  const scheduled = await repository.findBy({ absenceRecordId: absence.id, status: "scheduled" });
  const sourceRemaining = absence.debtMinutes
    - scheduled.filter((item) => item.id !== ignoredRecoveryId).reduce((sum, item) => sum + item.creditedMinutes, 0);
  const student = await manager.getRepository(Student).findOneBy({ id: absence.studentId });
  if (!student) throw new AppError(409, "CONFLICT", "Student associated with the recovery no longer exists.");
  const credited = Math.min(durationMinutes, sourceRemaining, student.recoveryMinutes);
  if (credited <= 0) throw new AppError(409, "CONFLICT", "There are no recoverable minutes left for this absence.");
  student.recoveryMinutes -= credited;
  student.revision += 1;
  await manager.getRepository(Student).save(student);
  return credited;
}

export function recoveryRouter(context: AppContext): Router {
  const router = Router();
  const admin = requireAdmin(context.auth, context.config);

  router.get("/absences", admin, async (request, response) => {
    const repository = context.getYearDataSource().getRepository(AbsenceRecord);
    const studentId = typeof request.query.studentId === "string" ? request.query.studentId : undefined;
    const date = typeof request.query.date === "string" ? request.query.date : undefined;
    response.json(await repository.find({
      where: {
        ...(studentId ? { studentId } : {}),
        ...(date ? { date } : {}),
      },
      order: { date: "DESC", createdAt: "DESC" },
    }));
  });

  router.post("/lesson-patterns/:id/absences", admin, validateBody("absence"), async (request, response) => {
    const id = String(request.params.id);
    const { date, kind } = request.body as { date: string; kind: "student" | "teacher" };
    parseDate(date);
    const dataSource = context.getYearDataSource();
    const absence = await dataSource.transaction(async (manager) => {
      const pattern = await manager.getRepository(LessonPattern).findOneBy({ id, status: "active" });
      if (!pattern) throw new AppError(404, "NOT_FOUND", "Lesson pattern was not found.");
      if (weekday(date) !== pattern.weekday) throw new AppError(400, "VALIDATION_ERROR", "Absence date does not match the lesson's weekday.");
      const [settings, holiday, closure] = await Promise.all([
        manager.getRepository("SchoolYearSettings").findOneBy({ id: 1 }),
        manager.getRepository("HolidayPeriod").createQueryBuilder("holiday")
          .where("holiday.startDate <= :date AND holiday.endDate >= :date", { date }).getCount(),
        manager.getRepository("ExceptionalClosure").countBy({ date }),
      ]);
      if (!settings || date < settings.startDate || date > settings.endDate) {
        throw new AppError(400, "VALIDATION_ERROR", "Absence date must be inside the academic year.");
      }
      if (holiday) throw new AppError(409, "CONFLICT", "The school is on holiday on this date.");
      if (closure) throw new AppError(409, "CONFLICT", "This date is already recorded as an exceptional closure.");
      const repository = manager.getRepository(AbsenceRecord);
      if (await repository.findOneBy({ lessonPatternId: id, date, status: "active" })) {
        throw new AppError(409, "CONFLICT", "An absence is already recorded for this lesson and date.");
      }
      const debtMinutes = kind === "teacher" ? pattern.endMinute - pattern.startMinute : 0;
      const result = await repository.save({
        id: randomUUID(),
        lessonPatternId: pattern.id,
        studentId: pattern.studentId,
        date,
        kind,
        debtMinutes,
        status: "active",
        revision: 1,
        createdAt: new Date(),
      });
      if (debtMinutes > 0) {
        const student = await manager.getRepository(Student).findOneBy({ id: pattern.studentId });
        if (!student) throw new AppError(409, "CONFLICT", "Student linked to lesson was not found.");
        student.recoveryMinutes += debtMinutes;
        student.revision += 1;
        await manager.getRepository(Student).save(student);
      }
      return result;
    });
    response.status(201).setHeader("ETag", '"1"').json(absence);
    context.realtime.broadcast({ type: "changed", resource: "absences", id: absence.id });
    context.realtime.broadcast({ type: "changed", resource: "students", id: absence.studentId });
  });

  router.delete("/absences/:id", admin, async (request, response) => {
    const id = String(request.params.id);
    const revision = revisionFromRequest(request);
    const dataSource = context.getYearDataSource();
    const outcome = await dataSource.transaction(async (manager) => {
      const repository = manager.getRepository(AbsenceRecord);
      const current = await repository.findOneBy({ id });
      if (!current) throw new AppError(404, "NOT_FOUND", "Absence record was not found.");
      if (current.revision !== revision) throw new AppError(412, "PRECONDITION_FAILED", "Absence record changed; refresh and retry.");
      if (current.status === "active") {
        await reverseAbsence(manager, current);
        current.revision += 1;
        await repository.save(current);
        return { reversed: current };
      }
      const recoveries = await manager.getRepository(RecoveryLesson).findBy({ absenceRecordId: current.id });
      if (recoveries.some((item) => item.status === "scheduled")) {
        throw new AppError(409, "CONFLICT", "Cancel or resolve scheduled recoveries before deleting this absence record.");
      }
      await manager.getRepository(RecoveryLesson).delete({ absenceRecordId: current.id });
      await repository.delete({ id, revision });
      return { reversed: null };
    });
    if (outcome.reversed) response.json(outcome.reversed);
    else response.status(204).end();
    context.realtime.broadcast({ type: "changed", resource: "absences", id });
    const studentId = outcome.reversed?.studentId;
    if (studentId) context.realtime.broadcast({ type: "changed", resource: "students", id: studentId });
  });

  router.get("/recoveries", admin, async (request, response) => {
    const studentId = typeof request.query.studentId === "string" ? request.query.studentId : undefined;
    response.json(await context.getYearDataSource().getRepository(RecoveryLesson).find({
      where: studentId ? { studentId } : {},
      order: { date: "ASC", startMinute: "ASC" },
    }));
  });

  router.post("/recoveries", admin, validateBody("recoveryCreate"), async (request, response) => {
    const dataSource = context.getYearDataSource();
    const body = request.body as {
      absenceRecordId: string; date: string; startTime: string; endTime: string; teacherId: string; classroomId: string;
    };
    parseDate(body.date);
    const startMinute = parseTime(body.startTime);
    const endMinute = parseTime(body.endTime);
    const recovery = await dataSource.transaction(async (manager) => {
      const absence = await manager.getRepository(AbsenceRecord).findOneBy({
        id: body.absenceRecordId,
        status: "active",
      });
      if (!absence || absence.debtMinutes <= 0) {
        throw new AppError(409, "CONFLICT", "This absence has no active recovery debt.");
      }
      const [minimum, teacher, classroom, student] = await Promise.all([
        minimumRecoveryDuration(manager, absence),
        manager.getRepository(Teacher).findOneBy({ id: body.teacherId }),
        manager.getRepository(Classroom).findOneBy({ id: body.classroomId }),
        manager.getRepository(Student).findOneBy({ id: absence.studentId }),
      ]);
      if (!teacher || !classroom || !student) throw new AppError(400, "VALIDATION_ERROR", "Teacher, classroom, and student must exist.");
      const pattern = absence.lessonPatternId
        ? await manager.getRepository(LessonPattern).findOneBy({ id: absence.lessonPatternId })
        : await manager.getRepository(LessonPattern).findOneBy({ studentId: student.id, status: "active" });
      if (!pattern) throw new AppError(409, "CONFLICT", "The recovery's instrument is unavailable.");
      const instrument = await manager.getRepository(Instrument).findOneBy({ id: pattern.instrumentId });
      if (!instrument) throw new AppError(409, "CONFLICT", "The recovery's instrument no longer exists.");
      const durationMinutes = endMinute - startMinute;
      if (durationMinutes < minimum) {
        throw new AppError(400, "VALIDATION_ERROR", "Recovery lesson cannot be shorter than the student's usual lesson.");
      }
      if ((instrument.noisy && !classroom.isInsulated) || (instrument.needsPiano && !classroom.hasPiano)) {
        throw new AppError(409, "CONFLICT", "The selected classroom is incompatible with the instrument.");
      }
      await ensureRecoverySlot(manager, {
        date: body.date,
        startMinute,
        endMinute,
        studentId: student.id,
        teacherId: teacher.id,
        classroomId: classroom.id,
      });
      const creditedMinutes = await reserveCredit(manager, absence, durationMinutes);
      return manager.getRepository(RecoveryLesson).save({
        id: randomUUID(),
        absenceRecordId: absence.id,
        studentId: student.id,
        teacherId: teacher.id,
        instrumentId: instrument.id,
        classroomId: classroom.id,
        date: body.date,
        startMinute,
        endMinute,
        durationMinutes,
        creditedMinutes,
        status: "scheduled",
        skippedBy: null,
        revision: 1,
        createdAt: new Date(),
        updatedAt: new Date(),
      });
    });
    response.status(201).setHeader("ETag", '"1"').json(recovery);
    context.realtime.broadcast({ type: "changed", resource: "recoveries", id: recovery.id, revision: recovery.revision });
    context.realtime.broadcast({ type: "changed", resource: "students", id: recovery.studentId });
  });

  router.patch("/recoveries/:id", admin, validateBody("recoveryStatus"), async (request, response) => {
    const id = String(request.params.id);
    const revision = revisionFromRequest(request);
    const { status, skippedBy } = request.body as {
      status: RecoveryLesson["status"];
      skippedBy: RecoveryLesson["skippedBy"];
    };
    if ((status === "skipped" && !skippedBy) || (status !== "skipped" && skippedBy !== null)) {
      throw new AppError(400, "VALIDATION_ERROR", "A skipped recovery must specify whether the student or teacher skipped it.");
    }
    const dataSource = context.getYearDataSource();
    const recovery = await dataSource.transaction(async (manager) => {
      const repository = manager.getRepository(RecoveryLesson);
      const current = await repository.findOneBy({ id });
      if (!current) throw new AppError(404, "NOT_FOUND", "Recovery lesson was not found.");
      if (current.revision !== revision) throw new AppError(412, "PRECONDITION_FAILED", "Recovery changed; refresh and retry.");
      if (current.status === status && current.skippedBy === skippedBy) return current;
      const student = await manager.getRepository(Student).findOneBy({ id: current.studentId });
      const absence = await manager.getRepository(AbsenceRecord).findOneBy({ id: current.absenceRecordId });
      if (!student || !absence) throw new AppError(409, "CONFLICT", "Recovery source is no longer available.");
      if (current.status === "scheduled" && status !== "scheduled") {
        student.recoveryMinutes += current.creditedMinutes;
        student.revision += 1;
        await manager.getRepository(Student).save(student);
      } else if (current.status !== "scheduled" && status === "scheduled") {
        if (absence.status !== "active") throw new AppError(409, "CONFLICT", "The source absence has been reversed.");
        const minimum = await minimumRecoveryDuration(manager, absence);
        if (current.durationMinutes < minimum) throw new AppError(409, "CONFLICT", "Recovery duration no longer meets the minimum.");
        await ensureRecoverySlot(manager, {
          date: current.date,
          startMinute: current.startMinute,
          endMinute: current.endMinute,
          studentId: current.studentId,
          teacherId: current.teacherId,
          classroomId: current.classroomId,
        }, current.id);
        current.creditedMinutes = await reserveCredit(manager, absence, current.durationMinutes, current.id);
      }
      current.status = status;
      current.skippedBy = skippedBy;
      current.revision += 1;
      current.updatedAt = new Date();
      return repository.save(current);
    });
    response.setHeader("ETag", `"${recovery.revision}"`).json(recovery);
    context.realtime.broadcast({ type: "changed", resource: "recoveries", id, revision: recovery.revision });
    context.realtime.broadcast({ type: "changed", resource: "students", id: recovery.studentId });
  });

  router.delete("/recoveries/:id", admin, async (request, response) => {
    const id = String(request.params.id);
    const revision = revisionFromRequest(request);
    const repository = context.getYearDataSource().getRepository(RecoveryLesson);
    const current = await repository.findOneBy({ id });
    if (!current) throw new AppError(404, "NOT_FOUND", "Recovery lesson was not found.");
    if (current.revision !== revision) throw new AppError(412, "PRECONDITION_FAILED", "Recovery changed; refresh and retry.");
    if (current.status === "scheduled") {
      throw new AppError(409, "CONFLICT", "Cancel or mark the recovery as skipped before deleting its history.");
    }
    await repository.delete({ id, revision });
    response.status(204).end();
    context.realtime.broadcast({ type: "changed", resource: "recoveries", id });
    context.realtime.broadcast({ type: "changed", resource: "students", id: current.studentId });
  });

  return router;
}
