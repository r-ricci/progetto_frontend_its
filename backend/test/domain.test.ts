import assert from "node:assert/strict";
import test from "node:test";
import { AppError } from "../src/domain/errors.js";
import { intervalsConflict, parseDate, parseTime } from "../src/domain/time.js";
import { validatePayload } from "../src/validation/schemas.js";

test("time parsing rejects invalid dates and times", () => {
  assert.throws(() => parseDate("2026-02-29"), AppError);
  assert.throws(() => parseTime("24:01"), AppError);
  assert.equal(parseTime("09:45"), 585);
  assert.equal(parseTime("24:00"), 1440);
});

test("intervals require a full six-minute gap", () => {
  assert.equal(intervalsConflict(540, 570, 576, 600), false);
  assert.equal(intervalsConflict(540, 570, 575, 600), true);
  assert.equal(intervalsConflict(540, 570, 560, 600), true);
});

test("AJV rejects extra fields and malformed recovery requests", () => {
  assert.throws(
    () => validatePayload("login", { username: "admin", password: "example-password", isAdmin: true }),
    (error: unknown) => error instanceof AppError && error.status === 400,
  );
  assert.throws(
    () => validatePayload("recoveryCreate", {
      absenceRecordId: "not-an-id",
      date: "2026-09-08",
      startTime: "10:00",
      endTime: "10:30",
      teacherId: "not-an-id",
      classroomId: "not-an-id",
    }),
    AppError,
  );
});
