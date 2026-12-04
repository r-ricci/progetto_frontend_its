import Ajv, { type AnySchema } from "ajv";
import { AppError } from "../domain/errors.js";

const identifier = { type: "string", format: "uuid" };
const date = { type: "string", pattern: "^\\d{4}-\\d{2}-\\d{2}$" };
const time = { type: "string", pattern: "^(?:[01]\\d|2[0-3]):[0-5]\\d$" };
const endOfDayTime = { type: "string", pattern: "^(?:(?:[01]\\d|2[0-3]):[0-5]\\d|24:00)$" };
const nullableContact = { anyOf: [{ type: "string", maxLength: 160 }, { type: "null" }] };
const nonEmptyName = { type: "string", minLength: 1, maxLength: 160 };
const noExtra = { additionalProperties: false };

export const schemas: Record<string, AnySchema> = {
  login: {
    type: "object",
    properties: {
      username: { type: "string", minLength: 1, maxLength: 80 },
      password: { type: "string", minLength: 1, maxLength: 256 },
    },
    required: ["username", "password"],
    ...noExtra,
  },
  refresh: {
    type: "object",
    properties: { refreshToken: { type: "string", minLength: 1, maxLength: 4096 } },
    required: ["refreshToken"],
    ...noExtra,
  },
  studentCreate: {
    type: "object",
    properties: {
      name: nonEmptyName,
      phone: nullableContact,
      email: { anyOf: [{ type: "string", maxLength: 254, format: "email" }, { type: "null" }] },
      instrumentId: identifier,
    },
    required: ["name", "phone", "email", "instrumentId"],
    ...noExtra,
  },
  teacherCreate: {
    type: "object",
    properties: {
      name: nonEmptyName,
      phone: nullableContact,
      email: { anyOf: [{ type: "string", maxLength: 254, format: "email" }, { type: "null" }] },
    },
    required: ["name", "phone", "email"],
    ...noExtra,
  },
  instrumentCreate: {
    type: "object",
    properties: {
      name: { type: "string", minLength: 1, maxLength: 120 },
      noisy: { type: "boolean" },
      needsPiano: { type: "boolean" },
    },
    required: ["name", "noisy", "needsPiano"],
    ...noExtra,
  },
  classroomCreate: {
    type: "object",
    properties: {
      name: { type: "string", minLength: 1, maxLength: 120 },
      isInsulated: { type: "boolean" },
      hasPiano: { type: "boolean" },
    },
    required: ["name", "isInsulated", "hasPiano"],
    ...noExtra,
  },
  schoolYearSettings: {
    type: "object",
    properties: { startDate: date, endDate: date },
    required: ["startDate", "endDate"],
    ...noExtra,
  },
  openingHours: {
    type: "object",
    properties: {
      weekday: { type: "integer", minimum: 1, maximum: 7 },
      openTime: time,
      closeTime: endOfDayTime,
    },
    required: ["weekday", "openTime", "closeTime"],
    ...noExtra,
  },
  holiday: {
    type: "object",
    properties: { label: { type: "string", minLength: 1, maxLength: 160 }, startDate: date, endDate: date },
    required: ["label", "startDate", "endDate"],
    ...noExtra,
  },
  closure: {
    type: "object",
    properties: { label: { type: "string", minLength: 1, maxLength: 160 }, date },
    required: ["label", "date"],
    ...noExtra,
  },
  patternCreate: {
    type: "object",
    properties: {
      weekday: { type: "integer", minimum: 1, maximum: 7 },
      startTime: time,
      endTime: endOfDayTime,
      studentId: identifier,
      teacherId: identifier,
      instrumentId: identifier,
      classroomId: identifier,
    },
    required: ["weekday", "startTime", "endTime", "studentId", "teacherId", "instrumentId", "classroomId"],
    ...noExtra,
  },
  quickEdit: {
    type: "object",
    properties: { enabled: { type: "boolean" } },
    required: ["enabled"],
    ...noExtra,
  },
  absence: {
    type: "object",
    properties: { date, kind: { enum: ["student", "teacher"] } },
    required: ["date", "kind"],
    ...noExtra,
  },
  availabilityQuery: {
    type: "object",
    properties: {
      date,
      studentId: identifier,
      teacherId: identifier,
      instrumentId: identifier,
      durationMinutes: { type: "integer", minimum: 1, maximum: 720 },
    },
    required: ["date", "studentId", "teacherId", "instrumentId", "durationMinutes"],
    ...noExtra,
  },
  weeklyAvailabilityQuery: {
    type: "object",
    properties: {
      studentId: identifier,
      teacherId: identifier,
      instrumentId: identifier,
      durationMinutes: { type: "integer", minimum: 1, maximum: 720 },
    },
    required: ["studentId", "teacherId", "instrumentId", "durationMinutes"],
    ...noExtra,
  },
  occurrenceRange: {
    type: "object",
    properties: { startDate: date, endDate: date },
    required: ["startDate", "endDate"],
    ...noExtra,
  },
  recoveryCreate: {
    type: "object",
    properties: {
      absenceRecordId: identifier,
      date,
      startTime: time,
      endTime: endOfDayTime,
      teacherId: identifier,
      classroomId: identifier,
    },
    required: ["absenceRecordId", "date", "startTime", "endTime", "teacherId", "classroomId"],
    ...noExtra,
  },
  recoveryStatus: {
    type: "object",
    properties: {
      status: { enum: ["scheduled", "skipped", "cancelled"] },
      skippedBy: { anyOf: [{ enum: ["student", "teacher"] }, { type: "null" }] },
    },
    required: ["status", "skippedBy"],
    ...noExtra,
  },
  yearCreate: {
    type: "object",
    properties: {
      year: { type: "string", pattern: "^\\d{4}-\\d{4}$" },
      startDate: date,
      endDate: date,
    },
    required: ["year", "startDate", "endDate"],
    ...noExtra,
  },
  operationConfirmation: {
    type: "object",
    properties: { targetYear: { type: "string", pattern: "^\\d{4}-\\d{4}$" } },
    required: ["targetYear"],
    ...noExtra,
  },
  deletionConfirmation: {
    type: "object",
    properties: {
      targetYear: { type: "string", pattern: "^\\d{4}-\\d{4}$" },
      backupConfirmed: { const: true },
    },
    required: ["targetYear", "backupConfirmed"],
    ...noExtra,
  },
};

const ajv = new Ajv({ allErrors: true, strict: true });
ajv.addFormat("uuid", /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
ajv.addFormat("email", /^[^\s@]+@[^\s@]+\.[^\s@]+$/);
const validators = new Map<string, ReturnType<typeof ajv.compile>>();

export function validatePayload(schemaName: string, value: unknown): void {
  const schema = schemas[schemaName];
  if (!schema) {
    throw new Error(`Unknown validation schema: ${schemaName}`);
  }
  let validate = validators.get(schemaName);
  if (!validate) {
    validate = ajv.compile(schema);
    validators.set(schemaName, validate);
  }
  if (!validate(value)) {
    const details = validate.errors?.map(({ instancePath, message, keyword }) => ({
      field: instancePath || "/",
      rule: keyword,
      message,
    }));
    throw new AppError(400, "VALIDATION_ERROR", "Request body is invalid.", details);
  }
}
