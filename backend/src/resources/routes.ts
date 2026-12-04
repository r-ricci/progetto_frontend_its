import { randomUUID } from "node:crypto";
import { Router, type Request, type Response } from "express";
import type { DeepPartial, EntityTarget, ObjectLiteral, QueryDeepPartialEntity, Repository } from "typeorm";
import type { AppContext } from "../app-context.js";
import { Classroom, Instrument, Student, Teacher } from "../database/entities.js";
import { AppError } from "../domain/errors.js";
import { calendarRouter } from "../calendar/routes.js";
import { schedulingRouter } from "../scheduling/routes.js";
import { recoveryRouter } from "../recovery/routes.js";
import { rolloverRouter } from "../rollover/routes.js";
import { requireAdmin, validateBody } from "../http/middleware.js";
import { schemas } from "../validation/schemas.js";

type VersionedRecord = ObjectLiteral & { id: string; revision: number };
type Data = Record<string, unknown>;

function routeId(request: Request): string {
  const value = request.params.id;
  const id = Array.isArray(value) ? value[0] : value;
  if (!id) throw new AppError(400, "VALIDATION_ERROR", "A resource ID is required.");
  return id;
}

function revisionFromRequest(request: Request): number {
  const raw = request.header("if-match");
  const match = raw ? /^"([1-9]\d*)"$/.exec(raw) : null;
  if (!match) {
    throw new AppError(428, "PRECONDITION_FAILED", "Send the current revision in the If-Match header.");
  }
  const revision = Number(match[1]);
  if (!Number.isSafeInteger(revision) || revision < 1) {
    throw new AppError(400, "VALIDATION_ERROR", "If-Match must contain a positive revision.");
  }
  return revision;
}

function respondWithRevision(response: Response, value: VersionedRecord): void {
  response.setHeader("ETag", `"${value.revision}"`);
  response.json(value);
}

function cleanTextFields(data: Data): Data {
  const cleaned: Data = { ...data };
  for (const key of ["name", "phone", "email"]) {
    if (typeof cleaned[key] === "string") cleaned[key] = cleaned[key].trim();
  }
  return cleaned;
}

function registerCrud<T extends VersionedRecord>(
  router: Router,
  context: AppContext,
  path: string,
  target: EntityTarget<T>,
  schemaName: string,
  resourceName: string,
  beforeWrite?: (repository: Repository<T>, data: Data, current?: T) => Promise<void>,
): void {
  const admin = requireAdmin(context.auth, context.config);

  router.get(path, admin, async (_request, response) => {
    const repository = context.getYearDataSource().getRepository(target);
    response.json(await repository.find());
  });

  router.post(path, admin, validateBody(schemaName), async (request, response) => {
    const repository = context.getYearDataSource().getRepository(target);
    const data = cleanTextFields(request.body as Data);
    await beforeWrite?.(repository, data);
    const record = repository.create({
      ...data,
      id: randomUUID(),
      revision: 1,
    } as DeepPartial<T>);
    const saved = await repository.save(record);
    response.status(201);
    respondWithRevision(response, saved);
    context.realtime.broadcast({ type: "changed", resource: resourceName, id: saved.id, revision: saved.revision });
  });

  router.put(`${path}/:id`, admin, validateBody(schemaName), async (request, response) => {
    const repository = context.getYearDataSource().getRepository(target);
    const id = routeId(request);
    const revision = revisionFromRequest(request);
    const current = await repository.findOneBy({ id } as never);
    if (!current) throw new AppError(404, "NOT_FOUND", `${resourceName} was not found.`);
    if (current.revision !== revision) {
      throw new AppError(412, "PRECONDITION_FAILED", `${resourceName} changed; refresh and review it before saving.`);
    }
    const data = cleanTextFields(request.body as Data);
    await beforeWrite?.(repository, data, current);
    const result = await repository.update(
      { id, revision } as never,
      { ...data, revision: revision + 1 } as unknown as QueryDeepPartialEntity<T>,
    );
    if (result.affected !== 1) {
      throw new AppError(412, "PRECONDITION_FAILED", `${resourceName} changed; refresh and review it before saving.`);
    }
    const saved = await repository.findOneBy({ id } as never);
    if (!saved) throw new AppError(500, "INTERNAL_ERROR", `Updated ${resourceName} could not be reloaded.`);
    respondWithRevision(response, saved);
    context.realtime.broadcast({ type: "changed", resource: resourceName, id: saved.id, revision: saved.revision });
  });

  router.delete(`${path}/:id`, admin, async (request, response) => {
    const repository = context.getYearDataSource().getRepository(target);
    const id = routeId(request);
    const revision = revisionFromRequest(request);
    const result = await repository.delete({ id, revision } as never);
    if (result.affected !== 1) {
      throw new AppError(412, "PRECONDITION_FAILED", `${resourceName} changed or no longer exists.`);
    }
    response.status(204).end();
    context.realtime.broadcast({ type: "changed", resource: resourceName, id });
  });
}

export function resourceRouter(context: AppContext): Router {
  const router = Router();

  registerCrud(router, context, "/students", Student, "studentCreate", "students", async (repo, data, current) => {
    const instrumentId = String(data.instrumentId);
    const exists = await context.getYearDataSource().getRepository(Instrument).exist({ where: { id: instrumentId } });
    if (!exists) throw new AppError(400, "VALIDATION_ERROR", "Selected instrument does not exist.");
    if (current && data.instrumentId !== current.instrumentId) {
      const hasPatterns = await context.getYearDataSource().getRepository("LessonPattern").exist({
        where: { studentId: current.id },
      });
      if (hasPatterns) {
        throw new AppError(409, "CONFLICT", "The student's instrument cannot change while timetable entries use it.");
      }
    }
  });

  registerCrud(router, context, "/teachers", Teacher, "teacherCreate", "teachers");
  registerCrud(router, context, "/instruments", Instrument, "instrumentCreate", "instruments", async (repo, data, current) => {
    if (current && (data.noisy !== current.noisy || data.needsPiano !== current.needsPiano)) {
      const patterns = await context.getYearDataSource().getRepository("LessonPattern").count({ where: { instrumentId: current.id } });
      if (patterns > 0) throw new AppError(409, "CONFLICT", "Room requirements cannot change while timetable entries use this instrument.");
    }
  });
  registerCrud(router, context, "/classrooms", Classroom, "classroomCreate", "classrooms", async (_repo, data, current) => {
    if (current && (data.isInsulated !== current.isInsulated || data.hasPiano !== current.hasPiano)) {
      const patterns = await context.getYearDataSource().getRepository("LessonPattern").count({ where: { classroomId: current.id } });
      if (patterns > 0) throw new AppError(409, "CONFLICT", "Room capabilities cannot change while timetable entries use this room.");
    }
  });

  router.use(calendarRouter(context));
  router.use(schedulingRouter(context));
  router.use(recoveryRouter(context));
  router.use(rolloverRouter(context));
  return router;
}
