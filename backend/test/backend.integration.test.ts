import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createServer } from "node:http";
import { once } from "node:events";
import test from "node:test";
import WebSocket from "ws";
import { AppContext } from "../src/app-context.js";
import { createApp } from "../src/app.js";
import { AuthenticationService, makeAccount } from "../src/auth/service.js";
import { createAcademicYearFile, initializeAccountsDatabase } from "../src/database/data-sources.js";
import {
  AdminAccount,
  Classroom,
  Instrument,
  OpeningHours,
  Student,
  Teacher,
} from "../src/database/entities.js";
import { RealtimeHub } from "../src/realtime/hub.js";

test("API rejects a concurrent double booking and accounts for absences and skipped recoveries", async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "music-school-api-"));
  const secrets = {
    accessTokenSecret: "a".repeat(48),
    refreshTokenSecret: "b".repeat(48),
  };
  const config = {
    host: "127.0.0.1",
    port: 0,
    dataDirectory: directory,
    accountsDatabasePath: path.join(directory, "accounts.sqlite"),
    corsOrigin: "http://localhost:5173",
    ...secrets,
  };

  let accounts: Awaited<ReturnType<typeof initializeAccountsDatabase>> | null = null;
  let year: Awaited<ReturnType<typeof createAcademicYearFile>> | null = null;
  let context: AppContext | null = null;
  let server: ReturnType<typeof createServer> | null = null;
  let socket: WebSocket | null = null;
  try {
    accounts = await initializeAccountsDatabase(config.accountsDatabasePath);
    const account = await makeAccount("admin-one", "correct-horse-battery-staple");
    await accounts.getRepository(AdminAccount).save(account);
    year = await createAcademicYearFile(
      path.join(directory, "academic-year-2026-2027.sqlite"),
      "2026-09-01",
      "2027-06-30",
    );

    const instrument = await year.getRepository(Instrument).save({
      id: randomUUID(), name: "Percussion", noisy: true, needsPiano: false, revision: 1,
    });
    const classroom = await year.getRepository(Classroom).save({
      id: randomUUID(), name: "Soundproof room", isInsulated: true, hasPiano: false, revision: 1,
    });
    const teacher = await year.getRepository(Teacher).save({
      id: randomUUID(), name: "Teacher One", phone: null, email: null, revision: 1,
    });
    const student = await year.getRepository(Student).save({
      id: randomUUID(), name: "Student One", phone: null, email: null, instrumentId: instrument.id,
      recoveryMinutes: 0, revision: 1,
    });
    await year.getRepository(OpeningHours).save([
      { id: randomUUID(), weekday: 1, openMinute: 540, closeMinute: 1020, revision: 1 },
      { id: randomUUID(), weekday: 2, openMinute: 540, closeMinute: 1020, revision: 1 },
    ]);

    const auth = new AuthenticationService(accounts, config);
    const login = await auth.login("admin-one", "correct-horse-battery-staple");
    server = createServer();
    const realtime = new RealtimeHub(server, config, config.corsOrigin);
    context = new AppContext(config, accounts, auth, realtime);
    context.yearDataSource = year;
    context.activeYear = "2026-2027";
    server.on("request", createApp(context));

    await new Promise<void>((resolve, reject) => {
      server!.once("error", reject);
      server!.listen(0, "127.0.0.1", resolve);
    });
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const baseUrl = `http://127.0.0.1:${address.port}/api/v1`;
    socket = new WebSocket(
      `ws://127.0.0.1:${address.port}/api/v1/events`,
      ["admin-events", login.tokens.accessToken],
    );
    await once(socket, "open");
    const changeEvent = once(socket, "message");
    const headers = {
      authorization: `Bearer ${login.tokens.accessToken}`,
      "content-type": "application/json",
    };
    const patternBody = {
      weekday: 1,
      startTime: "10:00",
      endTime: "10:30",
      studentId: student.id,
      teacherId: teacher.id,
      instrumentId: instrument.id,
      classroomId: classroom.id,
    };
    const bookings = await Promise.all([
      fetch(`${baseUrl}/lesson-patterns`, { method: "POST", headers, body: JSON.stringify(patternBody) }),
      fetch(`${baseUrl}/lesson-patterns`, { method: "POST", headers, body: JSON.stringify(patternBody) }),
    ]);
    assert.equal(bookings.filter((item) => item.status === 201).length, 1);
    assert.equal(bookings.filter((item) => item.status === 409).length, 1);
    const [message] = await changeEvent;
    assert.equal(JSON.parse(message.toString()).resource, "lesson-patterns");
    const created = await year.getRepository("LessonPattern").findOneBy({ studentId: student.id });
    assert.ok(created);

    const fiveMinuteGap = await fetch(`${baseUrl}/lesson-patterns`, {
      method: "POST",
      headers,
      body: JSON.stringify({ ...patternBody, startTime: "10:35", endTime: "11:05" }),
    });
    assert.equal(fiveMinuteGap.status, 409);

    const uninsulatedRoom = await year.getRepository(Classroom).save({
      id: randomUUID(), name: "Ordinary room", isInsulated: false, hasPiano: false, revision: 1,
    });
    const incompatibleRoom = await fetch(`${baseUrl}/lesson-patterns`, {
      method: "POST",
      headers,
      body: JSON.stringify({ ...patternBody, startTime: "12:00", endTime: "12:30", classroomId: uninsulatedRoom.id }),
    });
    assert.equal(incompatibleRoom.status, 409);
    assert.match((await incompatibleRoom.json() as { error: { message: string } }).error.message, /insulated/);

    const availability = await fetch(
      `${baseUrl}/availability?date=2026-09-08&studentId=${student.id}&teacherId=${teacher.id}&instrumentId=${instrument.id}&durationMinutes=30`,
      { headers },
    );
    assert.equal(availability.status, 200);
    assert.ok((await availability.json() as { slots: unknown[] }).slots.length > 0);

    const weeklyAvailability = await fetch(
      `${baseUrl}/availability/weekly?studentId=${student.id}&teacherId=${teacher.id}&instrumentId=${instrument.id}&durationMinutes=30`,
      { headers },
    );
    assert.equal(weeklyAvailability.status, 200);
    assert.ok((await weeklyAvailability.json() as { slots: unknown[] }).slots.length > 0);

    const absenceResponse = await fetch(`${baseUrl}/lesson-patterns/${created.id}/absences`, {
      method: "POST",
      headers,
      body: JSON.stringify({ date: "2026-09-14", kind: "teacher" }),
    });
    assert.equal(absenceResponse.status, 201);
    assert.equal((await year.getRepository(Student).findOneByOrFail({ id: student.id })).recoveryMinutes, 30);
    const absence = await absenceResponse.json() as { id: string };

    const recoveryResponse = await fetch(`${baseUrl}/recoveries`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        absenceRecordId: absence.id,
        date: "2026-09-08",
        startTime: "11:00",
        endTime: "11:45",
        teacherId: teacher.id,
        classroomId: classroom.id,
      }),
    });
    assert.equal(recoveryResponse.status, 201);
    const recovery = await recoveryResponse.json() as { id: string; creditedMinutes: number };
    assert.equal(recovery.creditedMinutes, 30);
    assert.equal((await year.getRepository(Student).findOneByOrFail({ id: student.id })).recoveryMinutes, 0);

    const skipResponse = await fetch(`${baseUrl}/recoveries/${recovery.id}`, {
      method: "PATCH",
      headers: { ...headers, "if-match": '"1"' },
      body: JSON.stringify({ status: "skipped", skippedBy: "student" }),
    });
    assert.equal(skipResponse.status, 200);
    assert.equal((await year.getRepository(Student).findOneByOrFail({ id: student.id })).recoveryMinutes, 30);

    const closure = await fetch(`${baseUrl}/closures`, {
      method: "POST",
      headers,
      body: JSON.stringify({ label: "Municipal closure", date: "2026-09-21" }),
    });
    assert.equal(closure.status, 201);
    assert.equal((await year.getRepository(Student).findOneByOrFail({ id: student.id })).recoveryMinutes, 60);
    const closureRecord = await closure.json() as { id: string };
    const closureDelete = await fetch(`${baseUrl}/closures/${closureRecord.id}`, {
      method: "DELETE",
      headers: { ...headers, "if-match": '"1"' },
    });
    assert.equal(closureDelete.status, 204);
    assert.equal((await year.getRepository(Student).findOneByOrFail({ id: student.id })).recoveryMinutes, 30);

    const refresh = await auth.refresh(login.tokens.refreshToken);
    await assert.rejects(() => auth.refresh(login.tokens.refreshToken));
    assert.ok(refresh.accessToken);
    socket.close();
    await once(socket, "close");
    socket = null;
  } finally {
    if (socket && socket.readyState !== WebSocket.CLOSED) socket.terminate();
    if (server?.listening) await new Promise<void>((resolve) => server!.close(() => resolve()));
    if (context) await context.close();
    else {
      if (year?.isInitialized) await year.destroy();
      if (accounts?.isInitialized) await accounts.destroy();
    }
    await fs.rm(directory, { recursive: true, force: true });
  }
});
