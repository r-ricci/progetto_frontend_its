import { randomUUID } from "node:crypto";
import { Router } from "express";
import type { EntityManager } from "typeorm";
import type { AppContext } from "../app-context.js";
import {
  AbsenceRecord,
  ExceptionalClosure,
  HolidayPeriod,
  LessonPattern,
  OpeningHours,
  RecoveryLesson,
  SchoolYearSettings,
} from "../database/entities.js";
import { AppError } from "../domain/errors.js";
import { reverseAbsence } from "../domain/recovery-accounting.js";
import { createClosureOccurrences } from "../domain/closure-service.js";
import { parseDate, parseTime, weekday } from "../domain/time.js";
import { requireAdmin, validateBody } from "../http/middleware.js";

function requestedRevision(request: { header(name: string): string | undefined }): number {
  const value = request.header("if-match");
  const match = value ? /^"([1-9]\d*)"$/.exec(value) : null;
  if (!match) {
    throw new AppError(428, "PRECONDITION_FAILED", "Send the current revision in the If-Match header.");
  }
  return Number(match[1]);
}

function inYear(date: string, settings: SchoolYearSettings): boolean {
  return date >= settings.startDate && date <= settings.endDate;
}

async function settingsFrom(manager: EntityManager): Promise<SchoolYearSettings> {
  const settings = await manager.getRepository(SchoolYearSettings).findOneBy({ id: 1 });
  if (!settings) throw new AppError(503, "SERVICE_UNAVAILABLE", "Academic-year settings are not initialized.");
  return settings;
}

async function reverseClosureOccurrences(manager: EntityManager, date: string): Promise<void> {
  const closures = await manager.getRepository(AbsenceRecord).findBy({
    date,
    kind: "school-closure",
    status: "active",
  });
  for (const absence of closures) await reverseAbsence(manager, absence);
}

async function assertHolidayRangeHasNoDatedLessons(
  manager: EntityManager,
  startDate: string,
  endDate: string,
): Promise<void> {
  const [absences, recoveries] = await Promise.all([
    manager.getRepository(AbsenceRecord).createQueryBuilder("absence")
      .where("absence.date BETWEEN :startDate AND :endDate", { startDate, endDate }).getCount(),
    manager.getRepository(RecoveryLesson).createQueryBuilder("recovery")
      .where("recovery.date BETWEEN :startDate AND :endDate AND recovery.status = 'scheduled'", {
        startDate, endDate,
      }).getCount(),
  ]);
  if (absences || recoveries) {
    throw new AppError(409, "CONFLICT", "Resolve dated lessons and absences before adding or moving a holiday over them.");
  }
}

export function calendarRouter(context: AppContext): Router {
  const router = Router();
  const admin = requireAdmin(context.auth, context.config);

  router.get("/school-year", admin, async (_request, response) => {
    const settings = await context.getYearDataSource().getRepository(SchoolYearSettings).findOneBy({ id: 1 });
    response.json(settings);
  });

  router.put("/school-year", admin, validateBody("schoolYearSettings"), async (request, response) => {
    const dataSource = context.getYearDataSource();
    const repository = dataSource.getRepository(SchoolYearSettings);
    const current = await repository.findOneBy({ id: 1 });
    if (!current) throw new AppError(503, "SERVICE_UNAVAILABLE", "Academic-year settings are not initialized.");
    if (current.timetableCompleted) throw new AppError(409, "CONFLICT", "The timetable has been marked complete.");
    if (current.revision !== requestedRevision(request)) {
      throw new AppError(412, "PRECONDITION_FAILED", "Academic-year settings changed; refresh and retry.");
    }
    const { startDate, endDate } = request.body as { startDate: string; endDate: string };
    parseDate(startDate);
    parseDate(endDate);
    if (startDate > endDate) throw new AppError(400, "VALIDATION_ERROR", "Start date must not follow end date.");
    const outsideHoliday = await dataSource.getRepository(HolidayPeriod)
      .createQueryBuilder("holiday")
      .where("holiday.startDate < :startDate OR holiday.endDate > :endDate", { startDate, endDate })
      .getCount();
    const outsideClosure = await dataSource.getRepository(ExceptionalClosure)
      .createQueryBuilder("closure")
      .where("closure.date < :startDate OR closure.date > :endDate", { startDate, endDate })
      .getCount();
    const outsideAbsence = await dataSource.getRepository(AbsenceRecord)
      .createQueryBuilder("absence")
      .where("absence.date < :startDate OR absence.date > :endDate", { startDate, endDate })
      .getCount();
    const outsideRecovery = await dataSource.getRepository(RecoveryLesson)
      .createQueryBuilder("recovery")
      .where("recovery.date < :startDate OR recovery.date > :endDate", { startDate, endDate })
      .getCount();
    if (outsideHoliday || outsideClosure || outsideAbsence || outsideRecovery) {
      throw new AppError(409, "CONFLICT", "Move or remove dated records before changing academic-year boundaries.");
    }
    current.startDate = startDate;
    current.endDate = endDate;
    current.revision += 1;
    await repository.save(current);
    response.setHeader("ETag", `"${current.revision}"`).json(current);
    context.realtime.broadcast({ type: "changed", resource: "school-year", revision: current.revision });
  });

  router.get("/opening-hours", admin, async (_request, response) => {
    response.json(await context.getYearDataSource().getRepository(OpeningHours).find({ order: { weekday: "ASC" } }));
  });

  router.put("/opening-hours/:weekday", admin, validateBody("openingHours"), async (request, response) => {
    const dataSource = context.getYearDataSource();
    const { weekday: day, openTime, closeTime } = request.body as {
      weekday: number; openTime: string; closeTime: string;
    };
    if (Number(request.params.weekday) !== day) {
      throw new AppError(400, "VALIDATION_ERROR", "Path weekday must match the request body.");
    }
    const openMinute = parseTime(openTime);
    const closeMinute = parseTime(closeTime);
    if (closeMinute <= openMinute) throw new AppError(400, "VALIDATION_ERROR", "Closing time must follow opening time.");
    const repo = dataSource.getRepository(OpeningHours);
    const current = await repo.findOneBy({ weekday: day });
    if (current) {
      if (current.revision !== requestedRevision(request)) throw new AppError(412, "PRECONDITION_FAILED", "Opening hours changed; refresh and retry.");
      const outOfHours = await dataSource.getRepository(LessonPattern).createQueryBuilder("lesson")
        .where("lesson.weekday = :day AND (lesson.startMinute < :openMinute OR lesson.endMinute > :closeMinute)", {
          day, openMinute, closeMinute,
        }).getCount();
      if (outOfHours > 0) throw new AppError(409, "CONFLICT", "Opening hours cannot exclude a scheduled lesson.");
      const outOfHoursRecovery = (await dataSource.getRepository(RecoveryLesson).findBy({ status: "scheduled" }))
        .some((recovery) => weekday(recovery.date) === day
          && (recovery.startMinute < openMinute || recovery.endMinute > closeMinute));
      if (outOfHoursRecovery) throw new AppError(409, "CONFLICT", "Opening hours cannot exclude a scheduled recovery.");
      current.openMinute = openMinute;
      current.closeMinute = closeMinute;
      current.revision += 1;
      await repo.save(current);
      response.setHeader("ETag", `"${current.revision}"`).json(current);
    } else {
      const inserted = await repo.save(repo.create({
        id: randomUUID(), weekday: day, openMinute, closeMinute, revision: 1,
      }));
      response.status(201).setHeader("ETag", '"1"').json(inserted);
    }
    context.realtime.broadcast({ type: "changed", resource: "opening-hours", id: String(day) });
  });

  router.delete("/opening-hours/:weekday", admin, async (request, response) => {
    const day = Number(request.params.weekday);
    const repo = context.getYearDataSource().getRepository(OpeningHours);
    const current = await repo.findOneBy({ weekday: day });
    if (!current) throw new AppError(404, "NOT_FOUND", "Opening hours were not found.");
    if (current.revision !== requestedRevision(request)) throw new AppError(412, "PRECONDITION_FAILED", "Opening hours changed; refresh and retry.");
    if (await context.getYearDataSource().getRepository(LessonPattern).countBy({ weekday: day })) {
      throw new AppError(409, "CONFLICT", "Remove or reschedule the weekday's lessons before closing it.");
    }
    if ((await context.getYearDataSource().getRepository(RecoveryLesson).findBy({ status: "scheduled" }))
      .some((recovery) => weekday(recovery.date) === day)) {
      throw new AppError(409, "CONFLICT", "Cancel or reschedule the weekday's recoveries before closing it.");
    }
    await repo.delete({ id: current.id, revision: current.revision });
    response.status(204).end();
    context.realtime.broadcast({ type: "changed", resource: "opening-hours", id: String(day) });
  });

  router.get("/holidays", admin, async (_request, response) => {
    response.json(await context.getYearDataSource().getRepository(HolidayPeriod).find({ order: { startDate: "ASC" } }));
  });
  router.post("/holidays", admin, validateBody("holiday"), async (request, response) => {
    const dataSource = context.getYearDataSource();
    const settings = await dataSource.getRepository(SchoolYearSettings).findOneBy({ id: 1 });
    if (!settings) throw new AppError(503, "SERVICE_UNAVAILABLE", "Academic-year settings are not initialized.");
    const { label, startDate, endDate } = request.body as { label: string; startDate: string; endDate: string };
    parseDate(startDate);
    parseDate(endDate);
    if (startDate > endDate || !inYear(startDate, settings) || !inYear(endDate, settings)) {
      throw new AppError(400, "VALIDATION_ERROR", "Holiday dates must be ordered and inside the academic year.");
    }
    if (await dataSource.getRepository(ExceptionalClosure).createQueryBuilder("closure")
      .where("closure.date BETWEEN :startDate AND :endDate", { startDate, endDate }).getCount()) {
      throw new AppError(409, "CONFLICT", "Remove overlapping exceptional closures before adding this holiday.");
    }
    await assertHolidayRangeHasNoDatedLessons(dataSource.manager, startDate, endDate);
    const item = await dataSource.getRepository(HolidayPeriod).save({
      id: randomUUID(), label: label.trim(), startDate, endDate, revision: 1,
    });
    response.status(201).setHeader("ETag", '"1"').json(item);
    context.realtime.broadcast({ type: "changed", resource: "holidays", id: item.id });
  });
  router.put("/holidays/:id", admin, validateBody("holiday"), async (request, response) => {
    const dataSource = context.getYearDataSource();
    const repo = dataSource.getRepository(HolidayPeriod);
    const current = await repo.findOneBy({ id: String(request.params.id) });
    if (!current) throw new AppError(404, "NOT_FOUND", "Holiday was not found.");
    if (current.revision !== requestedRevision(request)) throw new AppError(412, "PRECONDITION_FAILED", "Holiday changed; refresh and retry.");
    const settings = await settingsFrom(dataSource.manager);
    const { label, startDate, endDate } = request.body as { label: string; startDate: string; endDate: string };
    parseDate(startDate);
    parseDate(endDate);
    if (startDate > endDate || !inYear(startDate, settings) || !inYear(endDate, settings)) {
      throw new AppError(400, "VALIDATION_ERROR", "Holiday dates must be ordered and inside the academic year.");
    }
    if (await dataSource.getRepository(ExceptionalClosure).createQueryBuilder("closure")
      .where("closure.date BETWEEN :startDate AND :endDate", { startDate, endDate }).getCount()) {
      throw new AppError(409, "CONFLICT", "Remove overlapping exceptional closures before updating this holiday.");
    }
    await assertHolidayRangeHasNoDatedLessons(dataSource.manager, startDate, endDate);
    current.label = label.trim();
    current.startDate = startDate;
    current.endDate = endDate;
    current.revision += 1;
    await repo.save(current);
    response.setHeader("ETag", `"${current.revision}"`).json(current);
    context.realtime.broadcast({ type: "changed", resource: "holidays", id: current.id });
  });
  router.delete("/holidays/:id", admin, async (request, response) => {
    const repo = context.getYearDataSource().getRepository(HolidayPeriod);
    const current = await repo.findOneBy({ id: String(request.params.id) });
    if (!current) throw new AppError(404, "NOT_FOUND", "Holiday was not found.");
    if (current.revision !== requestedRevision(request)) throw new AppError(412, "PRECONDITION_FAILED", "Holiday changed; refresh and retry.");
    await repo.delete({ id: current.id, revision: current.revision });
    response.status(204).end();
    context.realtime.broadcast({ type: "changed", resource: "holidays", id: current.id });
  });

  router.get("/closures", admin, async (_request, response) => {
    response.json(await context.getYearDataSource().getRepository(ExceptionalClosure).find({ order: { date: "ASC" } }));
  });
  router.post("/closures", admin, validateBody("closure"), async (request, response) => {
    const dataSource = context.getYearDataSource();
    const { label, date } = request.body as { label: string; date: string };
    parseDate(date);
    const item = await dataSource.transaction(async (manager) => {
      const settings = await settingsFrom(manager);
      if (!inYear(date, settings)) throw new AppError(400, "VALIDATION_ERROR", "Closure date must be inside the academic year.");
      const holiday = await manager.getRepository(HolidayPeriod).createQueryBuilder("holiday")
        .where("holiday.startDate <= :date AND holiday.endDate >= :date", { date }).getCount();
      if (holiday) throw new AppError(409, "CONFLICT", "A holiday already closes this date.");
      const closure = await manager.getRepository(ExceptionalClosure).save({
        id: randomUUID(), label: label.trim(), date, revision: 1,
      });
      await createClosureOccurrences(manager, date);
      return closure;
    });
    response.status(201).setHeader("ETag", '"1"').json(item);
    context.realtime.broadcast({ type: "changed", resource: "closures", id: item.id });
    context.realtime.broadcast({ type: "changed", resource: "absences" });
  });
  router.put("/closures/:id", admin, validateBody("closure"), async (request, response) => {
    const dataSource = context.getYearDataSource();
    const id = String(request.params.id);
    const revision = requestedRevision(request);
    const { label, date } = request.body as { label: string; date: string };
    parseDate(date);
    const closure = await dataSource.transaction(async (manager) => {
      const repository = manager.getRepository(ExceptionalClosure);
      const current = await repository.findOneBy({ id });
      if (!current) throw new AppError(404, "NOT_FOUND", "Closure was not found.");
      if (current.revision !== revision) throw new AppError(412, "PRECONDITION_FAILED", "Closure changed; refresh and retry.");
      const settings = await settingsFrom(manager);
      if (!inYear(date, settings)) throw new AppError(400, "VALIDATION_ERROR", "Closure date must be inside the academic year.");
      const holiday = await manager.getRepository(HolidayPeriod).createQueryBuilder("holiday")
        .where("holiday.startDate <= :date AND holiday.endDate >= :date", { date }).getCount();
      if (holiday) throw new AppError(409, "CONFLICT", "A holiday already closes this date.");
      if (current.date !== date) {
        await reverseClosureOccurrences(manager, current.date);
        current.date = date;
        await createClosureOccurrences(manager, date);
      }
      current.label = label.trim();
      current.revision += 1;
      return repository.save(current);
    });
    response.setHeader("ETag", `"${closure.revision}"`).json(closure);
    context.realtime.broadcast({ type: "changed", resource: "closures", id, revision: closure.revision });
    context.realtime.broadcast({ type: "changed", resource: "absences" });
  });
  router.delete("/closures/:id", admin, async (request, response) => {
    const dataSource = context.getYearDataSource();
    const id = String(request.params.id);
    const revision = requestedRevision(request);
    await dataSource.transaction(async (manager) => {
      const repo = manager.getRepository(ExceptionalClosure);
      const closure = await repo.findOneBy({ id });
      if (!closure) throw new AppError(404, "NOT_FOUND", "Closure was not found.");
      if (closure.revision !== revision) throw new AppError(412, "PRECONDITION_FAILED", "Closure changed; refresh and retry.");
      await reverseClosureOccurrences(manager, closure.date);
      await repo.delete({ id, revision });
    });
    response.status(204).end();
    context.realtime.broadcast({ type: "changed", resource: "closures", id });
    context.realtime.broadcast({ type: "changed", resource: "absences" });
  });

  return router;
}
