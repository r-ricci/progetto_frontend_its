import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createServer } from "node:http";
import test from "node:test";
import { AppContext } from "../src/app-context.js";
import { createApp } from "../src/app.js";
import { AuthenticationService, makeAccount } from "../src/auth/service.js";
import {
  createAcademicYearFile,
  initializeAccountsDatabase,
  initializeReadOnlyYearDatabase,
} from "../src/database/data-sources.js";
import {
  AdminAccount,
  Classroom,
  Instrument,
  LessonPattern,
  Student,
  Teacher,
  YearRegistry,
} from "../src/database/entities.js";
import { RealtimeHub } from "../src/realtime/hub.js";

test("rollover copies allowed reference data, carries debt, and requires unanimous operations", async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "music-school-rollover-"));
  const config = {
    host: "127.0.0.1",
    port: 0,
    dataDirectory: directory,
    accountsDatabasePath: path.join(directory, "accounts.sqlite"),
    corsOrigin: "http://localhost:5173",
    accessTokenSecret: "a".repeat(48),
    refreshTokenSecret: "b".repeat(48),
  };
  let accounts: Awaited<ReturnType<typeof initializeAccountsDatabase>> | null = null;
  let initialYear: Awaited<ReturnType<typeof createAcademicYearFile>> | null = null;
  let context: AppContext | null = null;
  let server: ReturnType<typeof createServer> | null = null;
  try {
    accounts = await initializeAccountsDatabase(config.accountsDatabasePath);
    const usernames = ["secretary-one", "secretary-two", "director"];
    const admins = await Promise.all(usernames.map((username) => makeAccount(username, "correct-horse-battery-staple")));
    await accounts.getRepository(AdminAccount).insert(admins);
    initialYear = await createAcademicYearFile(
      path.join(directory, "academic-year-2026-2027.sqlite"),
      "2026-09-01",
      "2027-06-30",
    );
    await accounts.getRepository(YearRegistry).insert({
      year: "2026-2027",
      databasePath: path.join(directory, "academic-year-2026-2027.sqlite"),
      status: "active",
      createdAt: new Date(),
    });
    const instrument = await initialYear.getRepository(Instrument).save({
      id: randomUUID(), name: "Violin", noisy: false, needsPiano: false, revision: 1,
    });
    const classroom = await initialYear.getRepository(Classroom).save({
      id: randomUUID(), name: "Room One", isInsulated: false, hasPiano: true, revision: 1,
    });
    const teacher = await initialYear.getRepository(Teacher).save({
      id: randomUUID(), name: "Teacher One", phone: null, email: null, revision: 1,
    });
    const student = await initialYear.getRepository(Student).save({
      id: randomUUID(), name: "Student One", phone: "555-0101", email: "parent@example.test",
      instrumentId: instrument.id, recoveryMinutes: 45, revision: 1,
    });
    await initialYear.getRepository(LessonPattern).save({
      id: randomUUID(), weekday: 1, startMinute: 600, endMinute: 630, studentId: student.id,
      teacherId: teacher.id, instrumentId: instrument.id, classroomId: classroom.id,
      status: "active", revision: 1,
    });

    const auth = new AuthenticationService(accounts, config);
    const tokens = await Promise.all(usernames.map(async (username) => (
      (await auth.login(username, "correct-horse-battery-staple")).tokens.accessToken
    )));
    server = createServer();
    const realtime = new RealtimeHub(server, config, config.corsOrigin);
    context = new AppContext(config, accounts, auth, realtime);
    context.activeYear = "2026-2027";
    context.yearDataSource = initialYear;
    server.on("request", createApp(context));
    await new Promise<void>((resolve, reject) => {
      server!.once("error", reject);
      server!.listen(0, "127.0.0.1", resolve);
    });
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const baseUrl = `http://127.0.0.1:${address.port}/api/v1`;

    const firstVote = await fetch(`${baseUrl}/years/2026-2027/timetable-completion/confirm`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${tokens[0]}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ targetYear: "2026-2027" }),
    });
    assert.equal((await firstVote.json() as { confirmations: number }).confirmations, 1);
    const withdrawnVote = await fetch(`${baseUrl}/years/2026-2027/timetable-completion/confirmation`, {
      method: "DELETE",
      headers: { authorization: `Bearer ${tokens[0]}` },
    });
    assert.equal((await withdrawnVote.json() as { confirmations: number }).confirmations, 0);

    for (let index = 0; index < 3; index += 1) {
      const response = await fetch(`${baseUrl}/years/2026-2027/timetable-completion/confirm`, {
        method: "POST",
        headers: {
          authorization: `Bearer ${tokens[index]}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({ targetYear: "2026-2027" }),
      });
      assert.equal(response.status, 200);
      assert.equal((await response.json() as { executed: boolean }).executed, index === 2);
      if (index < 2) {
        await fs.access(path.join(directory, "academic-year-2026-2027.sqlite"));
      }
    }

    const creation = await fetch(`${baseUrl}/years`, {
      method: "POST",
      headers: { authorization: `Bearer ${tokens[0]}`, "content-type": "application/json" },
      body: JSON.stringify({
        year: "2027-2028",
        startDate: "2027-09-01",
        endDate: "2028-06-30",
      }),
    });
    assert.equal(creation.status, 201);
    const activeYear = context.getYearDataSource();
    const copiedStudent = await activeYear.getRepository(Student).findOneByOrFail({ id: student.id });
    assert.equal(copiedStudent.recoveryMinutes, 45);
    const carryForward = await activeYear.getRepository("AbsenceRecord").findOneBy({
      studentId: student.id,
      kind: "carry-forward",
    });
    assert.ok(carryForward);
    assert.equal(await activeYear.getRepository(LessonPattern).count(), 0);

    const download = await fetch(`${baseUrl}/years/2026-2027/database`, {
      headers: { authorization: `Bearer ${tokens[0]}` },
    });
    assert.equal(download.status, 200);
    const sqliteHeader = Buffer.from(await download.arrayBuffer()).subarray(0, 16).toString("utf8");
    assert.equal(sqliteHeader, "SQLite format 3\u0000");

    const archivedView = await fetch(`${baseUrl}/years/2026-2027/view`, {
      headers: { authorization: `Bearer ${tokens[0]}` },
    });
    assert.equal(archivedView.status, 200);
    const archive = await archivedView.json() as {
      year: string;
      lessonPatterns: LessonPattern[];
      students: Student[];
    };
    assert.equal(archive.year, "2026-2027");
    assert.equal(archive.lessonPatterns.length, 1);
    assert.equal(archive.students[0]?.id, student.id);

    const activeYearView = await fetch(`${baseUrl}/years/2027-2028/view`, {
      headers: { authorization: `Bearer ${tokens[0]}` },
    });
    assert.equal(activeYearView.status, 409);

    const readOnlyDatabase = await initializeReadOnlyYearDatabase(path.join(directory, "academic-year-2026-2027.sqlite"));
    try {
      await assert.rejects(() => readOnlyDatabase.getRepository(Student).save({ ...student, id: randomUUID() }), /readonly/i);
    } finally {
      await readOnlyDatabase.destroy();
    }

    const deletionRoute = await fetch(`${baseUrl}/years/2026-2027/deletion/confirm`, {
      method: "POST",
      headers: { authorization: `Bearer ${tokens[0]}`, "content-type": "application/json" },
      body: JSON.stringify({ targetYear: "2026-2027", backupConfirmed: true }),
    });
    assert.equal(deletionRoute.status, 404);
    assert.equal((await accounts.getRepository(YearRegistry).findOneByOrFail({ year: "2026-2027" })).status, "archived");
    await fs.access(path.join(directory, "academic-year-2026-2027.sqlite"));
  } finally {
    if (server?.listening) await new Promise<void>((resolve) => server!.close(() => resolve()));
    if (context) await context.close();
    else {
      if (initialYear?.isInitialized) await initialYear.destroy();
      if (accounts?.isInitialized) await accounts.destroy();
    }
    await fs.rm(directory, { recursive: true, force: true });
  }
});
