import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createReadStream } from "node:fs";
import { Router } from "express";
import type { DataSource } from "typeorm";
import type { AppContext } from "../app-context.js";
import { YearRegistry, AdminOperation } from "../database/entities.js";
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
import { createAcademicYearFile } from "../database/data-sources.js";
import { createSqliteBackup } from "../database/backup.js";
import { AppError } from "../domain/errors.js";
import { parseDate } from "../domain/time.js";
import { requireAdmin, validateBody } from "../http/middleware.js";

type OperationKind = AdminOperation["kind"];

function assertAcademicYear(value: string): void {
  const match = /^(\d{4})-(\d{4})$/.exec(value);
  if (!match || Number(match[2]) !== Number(match[1]) + 1) {
    throw new AppError(400, "VALIDATION_ERROR", "Academic year must use consecutive years, such as 2026-2027.");
  }
}

async function vote(
  context: AppContext,
  kind: OperationKind,
  targetYear: string,
  accountId: string,
): Promise<number> {
  const repository = context.accountsDataSource.getRepository(AdminOperation);
  await context.accountsDataSource.transaction(async (manager) => {
    const votes = manager.getRepository(AdminOperation);
    const existing = await votes.findOneBy({ kind, targetYear, confirmedBy: accountId });
    if (!existing) {
      await votes.insert({ id: randomUUID(), kind, targetYear, confirmedBy: accountId, createdAt: new Date() });
    }
  });
  return repository.countBy({ kind, targetYear });
}

async function revokeVote(
  context: AppContext,
  kind: OperationKind,
  targetYear: string,
  accountId: string,
): Promise<number> {
  const repository = context.accountsDataSource.getRepository(AdminOperation);
  const count = await repository.countBy({ kind, targetYear });
  if (count >= 3) throw new AppError(409, "CONFLICT", "The operation has already been executed; its confirmation cannot be withdrawn.");
  await repository.delete({ kind, targetYear, confirmedBy: accountId });
  return repository.countBy({ kind, targetYear });
}

async function completeTimetable(context: AppContext, year: string): Promise<void> {
  if (context.activeYear !== year) throw new AppError(409, "CONFLICT", "Only the active academic year can be completed.");
  const dataSource = context.getYearDataSource();
  await dataSource.transaction(async (manager) => {
    const settings = await manager.getRepository(SchoolYearSettings).findOneBy({ id: 1 });
    if (!settings) throw new AppError(503, "SERVICE_UNAVAILABLE", "Academic-year settings are missing.");
    if (settings.timetableCompleted) return;

    const activePatterns = await manager.getRepository(LessonPattern).findBy({ status: "active" });
    const usedStudentIds = new Set(activePatterns.map((item) => item.studentId));
    const students = await manager.getRepository(Student).find();
    for (const student of students) {
      if (usedStudentIds.has(student.id)) continue;
      await manager.getRepository(RecoveryLesson).delete({ studentId: student.id });
      await manager.getRepository(AbsenceRecord).delete({ studentId: student.id });
      await manager.getRepository(LessonPattern).delete({ studentId: student.id });
      await manager.getRepository(Student).delete({ id: student.id });
    }

    const allPatterns = await manager.getRepository(LessonPattern).find();
    const allPatternTeacherIds = new Set(allPatterns.map((item) => item.teacherId));
    const teachers = await manager.getRepository(Teacher).find();
    for (const teacher of teachers) {
      if (allPatternTeacherIds.has(teacher.id)) continue;
      if (await manager.getRepository(RecoveryLesson).countBy({ teacherId: teacher.id })) continue;
      await manager.getRepository(Teacher).delete({ id: teacher.id });
    }

    settings.timetableCompleted = true;
    settings.timetableQuickEdit = false;
    settings.revision += 1;
    await manager.getRepository(SchoolYearSettings).save(settings);
  });
  context.realtime.broadcast({ type: "changed", resource: "school-year" });
  context.realtime.broadcast({ type: "changed", resource: "students" });
  context.realtime.broadcast({ type: "changed", resource: "teachers" });
}

async function copyReferenceData(source: DataSource, target: DataSource, startDate: string): Promise<void> {
  await target.transaction(async (manager) => {
    const [instruments, classrooms, teachers, students] = await Promise.all([
      source.getRepository(Instrument).find(),
      source.getRepository(Classroom).find(),
      source.getRepository(Teacher).find(),
      source.getRepository(Student).find(),
    ]);
    if (instruments.length) {
      await manager.getRepository(Instrument).insert(instruments.map(({ id, name, noisy, needsPiano }) => ({
        id, name, noisy, needsPiano, revision: 1, createdAt: new Date(), updatedAt: new Date(),
      })));
    }
    if (classrooms.length) {
      await manager.getRepository(Classroom).insert(classrooms.map(({ id, name, isInsulated, hasPiano }) => ({
        id, name, isInsulated, hasPiano, revision: 1, createdAt: new Date(), updatedAt: new Date(),
      })));
    }
    if (teachers.length) {
      await manager.getRepository(Teacher).insert(teachers.map(({ id, name, phone, email }) => ({
        id, name, phone, email, revision: 1, createdAt: new Date(), updatedAt: new Date(),
      })));
    }
    if (students.length) {
      await manager.getRepository(Student).insert(students.map(({
        id, name, phone, email, instrumentId, recoveryMinutes,
      }) => ({
        id, name, phone, email, instrumentId, recoveryMinutes, revision: 1, createdAt: new Date(), updatedAt: new Date(),
      })));
    }
    for (const student of students) {
      if (student.recoveryMinutes <= 0) continue;
      await manager.getRepository(AbsenceRecord).insert({
        id: randomUUID(),
        lessonPatternId: null,
        studentId: student.id,
        date: startDate,
        kind: "carry-forward",
        debtMinutes: student.recoveryMinutes,
        status: "active",
        revision: 1,
        createdAt: new Date(),
      });
    }
  });
}

function assertDataPath(context: AppContext, filePath: string): void {
  const resolved = path.resolve(filePath);
  const root = path.resolve(context.config.dataDirectory) + path.sep;
  if (!resolved.startsWith(root) || path.dirname(resolved) !== path.resolve(context.config.dataDirectory)) {
    throw new AppError(500, "INTERNAL_ERROR", "Academic-year database path is outside the configured data directory.");
  }
}

async function deleteYearDatabase(context: AppContext, year: string): Promise<void> {
  const repository = context.accountsDataSource.getRepository(YearRegistry);
  const record = await repository.findOneBy({ year });
  if (!record) throw new AppError(404, "NOT_FOUND", "Academic year was not found or was already deleted.");
  if (record.status === "active") throw new AppError(409, "CONFLICT", "The active academic-year database cannot be deleted.");
  assertDataPath(context, record.databasePath);
  const database = record.databasePath;
  for (const file of [database, `${database}-wal`, `${database}-shm`]) {
    try {
      const info = await fs.lstat(file);
      if (info.isSymbolicLink() || !info.isFile()) {
        throw new AppError(409, "CONFLICT", "Database file is not a regular file.");
      }
      await fs.rm(file);
    } catch (error) {
      if (error instanceof AppError) throw error;
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  }
  await repository.delete({ year, status: "archived" });
}

export function rolloverRouter(context: AppContext): Router {
  const router = Router();
  const admin = requireAdmin(context.auth, context.config);

  router.get("/years", admin, async (_request, response) => {
    response.json(await context.accountsDataSource.getRepository(YearRegistry).find({ order: { year: "ASC" } }));
  });

  router.get("/years/:year/confirmations", admin, async (request, response) => {
    const targetYear = String(request.params.year);
    const operations = context.accountsDataSource.getRepository(AdminOperation);
    const [completionVotes, deletionVotes, registryRecord] = await Promise.all([
      operations.findBy({ kind: "complete-timetable", targetYear }),
      operations.findBy({ kind: "delete-year-database", targetYear }),
      context.accountsDataSource.getRepository(YearRegistry).findOneBy({ year: targetYear }),
    ]);
    response.json({
      targetYear,
      exists: Boolean(registryRecord),
      timetableCompleted: targetYear === context.activeYear
        ? Boolean(await context.getYearDataSource().getRepository(SchoolYearSettings).findOneBy({ id: 1 }).then((settings) => settings?.timetableCompleted))
        : false,
      completionConfirmations: completionVotes.length,
      completionConfirmedByCurrentAdmin: completionVotes.some((vote) => vote.confirmedBy === request.admin!.id),
      deletionConfirmations: deletionVotes.length,
      deletionConfirmedByCurrentAdmin: deletionVotes.some((vote) => vote.confirmedBy === request.admin!.id),
    });
  });

  router.get("/years/:year/database", admin, async (request, response, next) => {
    const year = String(request.params.year);
    const record = await context.accountsDataSource.getRepository(YearRegistry).findOneBy({ year });
    if (!record) throw new AppError(404, "NOT_FOUND", "Academic year was not found.");
    assertDataPath(context, record.databasePath);
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), "music-school-db-"));
    await fs.chmod(directory, 0o700);
    const snapshotPath = path.join(directory, "snapshot.sqlite");
    try {
      await createSqliteBackup(record.databasePath, snapshotPath);
      response.setHeader("Content-Type", "application/vnd.sqlite3");
      response.setHeader("Content-Disposition", `attachment; filename="academic-year-${year}.sqlite"`);
      let cleanupStarted = false;
      const cleanup = () => {
        if (cleanupStarted) return;
        cleanupStarted = true;
        void fs.rm(directory, { recursive: true, force: true }).catch((error: unknown) => {
          console.error("Temporary database snapshot cleanup failed", error);
        });
      };
      response.once("finish", cleanup);
      response.once("close", cleanup);
      createReadStream(snapshotPath).on("error", next).pipe(response);
    } catch (error) {
      await fs.rm(directory, { recursive: true, force: true });
      next(error);
    }
  });

  router.post("/years", admin, validateBody("yearCreate"), async (request, response) => {
    const { year, startDate, endDate } = request.body as {
      year: string; startDate: string; endDate: string;
    };
    assertAcademicYear(year);
    parseDate(startDate);
    parseDate(endDate);
    if (startDate > endDate || !startDate.startsWith(year.slice(0, 4)) || !endDate.startsWith(year.slice(5))) {
      throw new AppError(400, "VALIDATION_ERROR", "Academic-year dates do not match the selected year.");
    }
    const activeRecord = await context.accountsDataSource.getRepository(YearRegistry).findOneBy({ status: "active" });
    if (!activeRecord || !context.yearDataSource || !context.activeYear) {
      throw new AppError(409, "CONFLICT", "An active academic year is required before rollover.");
    }
    const previousEndYear = Number(context.activeYear.slice(5));
    if (Number(year.slice(0, 4)) !== previousEndYear) {
      throw new AppError(400, "VALIDATION_ERROR", "New academic year must begin the year after the current one.");
    }
    const currentSettings = await context.yearDataSource.getRepository(SchoolYearSettings).findOneBy({ id: 1 });
    if (!currentSettings?.timetableCompleted) {
      throw new AppError(409, "CONFLICT", "All three administrators must mark the current timetable complete before rollover.");
    }
    const dataDirectory = context.config.dataDirectory;
    const databasePath = path.join(dataDirectory, `academic-year-${year}.sqlite`);
    const accounts = context.accountsDataSource.getRepository(YearRegistry);
    await context.accountsDataSource.transaction(async (manager) => {
      if (await manager.getRepository(YearRegistry).findOneBy({ year })) {
        throw new AppError(409, "CONFLICT", "That academic year already exists.");
      }
      await manager.getRepository(YearRegistry).insert({
        year,
        databasePath,
        status: "archived",
        createdAt: new Date(),
      });
    });

    let target: DataSource | null = null;
    let activated = false;
    try {
      target = await createAcademicYearFile(databasePath, startDate, endDate);
      await copyReferenceData(context.yearDataSource, target, startDate);
      await context.accountsDataSource.transaction(async (manager) => {
        const records = manager.getRepository(YearRegistry);
        const previous = await records.findOneBy({ year: context.activeYear! });
        const reserved = await records.findOneBy({ year });
        if (!previous || previous.status !== "active" || !reserved || reserved.status !== "archived") {
          throw new AppError(409, "CONFLICT", "Academic-year registry changed during rollover.");
        }
        previous.status = "archived";
        reserved.status = "active";
        await records.save(previous);
        await records.save(reserved);
      });
      activated = true;
      await context.replaceActiveYear(year, target);
      target = null;
      response.status(201).json({ year, status: "active", previousYear: activeRecord.year });
      context.realtime.broadcast({ type: "changed", resource: "academic-years" });
    } catch (error) {
      if (target?.isInitialized) await target.destroy();
      if (!activated) {
        for (const file of [databasePath, `${databasePath}-wal`, `${databasePath}-shm`]) {
          await fs.rm(file, { force: true });
        }
        await context.accountsDataSource.getRepository(YearRegistry).delete({ year, status: "archived" });
      }
      throw error;
    }
  });

  router.post("/years/:year/timetable-completion/confirm", admin, validateBody("operationConfirmation"), async (request, response) => {
    const year = String(request.params.year);
    if (request.body.targetYear !== year) throw new AppError(400, "VALIDATION_ERROR", "Target year must match the path.");
    if (context.activeYear !== year) throw new AppError(409, "CONFLICT", "Only the active year can be completed.");
    const confirmations = await vote(context, "complete-timetable", year, request.admin!.id);
    if (confirmations === 3) await completeTimetable(context, year);
    response.json({ targetYear: year, confirmations, required: 3, executed: confirmations === 3 });
  });
  router.delete("/years/:year/timetable-completion/confirmation", admin, async (request, response) => {
    const year = String(request.params.year);
    if (context.activeYear !== year) throw new AppError(409, "CONFLICT", "Only the active year can be completed.");
    const confirmations = await revokeVote(context, "complete-timetable", year, request.admin!.id);
    response.json({ targetYear: year, confirmations, required: 3, executed: false });
  });

  router.post("/years/:year/deletion/confirm", admin, validateBody("deletionConfirmation"), async (request, response) => {
    const year = String(request.params.year);
    if (request.body.targetYear !== year) throw new AppError(400, "VALIDATION_ERROR", "Target year must match the path.");
    const target = await context.accountsDataSource.getRepository(YearRegistry).findOneBy({ year });
    if (!target || target.status === "active") throw new AppError(409, "CONFLICT", "Only an archived academic-year database can be deleted.");
    const confirmations = await vote(context, "delete-year-database", year, request.admin!.id);
    if (confirmations === 3) await deleteYearDatabase(context, year);
    response.json({ targetYear: year, confirmations, required: 3, executed: confirmations === 3 });
  });
  router.delete("/years/:year/deletion/confirmation", admin, async (request, response) => {
    const year = String(request.params.year);
    if (context.activeYear === year) throw new AppError(409, "CONFLICT", "The active year cannot be deleted.");
    if (!await context.accountsDataSource.getRepository(YearRegistry).findOneBy({ year })) {
      throw new AppError(404, "NOT_FOUND", "Academic year was not found or already deleted.");
    }
    const confirmations = await revokeVote(context, "delete-year-database", year, request.admin!.id);
    response.json({ targetYear: year, confirmations, required: 3, executed: false });
  });

  return router;
}
