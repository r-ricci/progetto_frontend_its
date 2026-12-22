import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import os from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";
import fs from "node:fs/promises";
import { AppContext } from "../src/app-context.js";
import { createApp } from "../src/app.js";
import { AuthenticationService, makeAccount } from "../src/auth/service.js";
import { createAcademicYearFile, initializeAccountsDatabase } from "../src/database/data-sources.js";
import {
  AdminAccount,
  Classroom,
  Instrument,
  LessonPattern,
  OpeningHours,
  Student,
  Teacher,
} from "../src/database/entities.js";
import { RealtimeHub } from "../src/realtime/hub.js";

const year = "2026-2027";
const warmupRequests = 2;
const measuredRequests = 3;
const concurrentRequests = 3;
const perDayLessonCounts = [128, 128, 128, 128, 128, 60];

interface Measurement {
  milliseconds: number;
  response: { slots: unknown[] };
}

async function measureRequest(url: string, token: string): Promise<Measurement> {
  const start = performance.now();
  const response = await fetch(url, {
    headers: { authorization: `Bearer ${token}` },
  });
  if (!response.ok) {
    throw new Error(`Availability request failed with ${response.status}: ${await response.text()}`);
  }
  const result = await response.json() as { slots: unknown[] };
  return { milliseconds: performance.now() - start, response: result };
}

async function run(): Promise<void> {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "music-school-availability-benchmark-"));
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
  let academicYear: Awaited<ReturnType<typeof createAcademicYearFile>> | null = null;
  let context: AppContext | null = null;
  let server: ReturnType<typeof createServer> | null = null;

  try {
    accounts = await initializeAccountsDatabase(config.accountsDatabasePath);
    await accounts.getRepository(AdminAccount).save(
      await makeAccount("benchmark-admin", "correct-horse-battery-staple"),
    );
    academicYear = await createAcademicYearFile(
      path.join(directory, `academic-year-${year}.sqlite`),
      "2026-09-01",
      "2027-06-30",
    );

    const instruments = Array.from({ length: 12 }, (_, index) => ({
      id: randomUUID(),
      name: index === 0 ? "Percussion" : `Instrument ${index + 1}`,
      noisy: index === 0,
      needsPiano: false,
      revision: 1,
    }));
    await academicYear.getRepository(Instrument).insert(instruments);

    const classrooms = Array.from({ length: 12 }, (_, index) => ({
      id: randomUUID(),
      name: `Classroom ${index + 1}`,
      isInsulated: index < 3,
      hasPiano: index >= 3,
      revision: 1,
    }));
    await academicYear.getRepository(Classroom).insert(classrooms);

    const teachers = Array.from({ length: 40 }, (_, index) => ({
      id: randomUUID(),
      name: `Teacher ${index + 1}`,
      phone: null,
      email: null,
      revision: 1,
    }));
    await academicYear.getRepository(Teacher).insert(teachers);

    const students = Array.from({ length: 600 }, (_, index) => ({
      id: randomUUID(),
      name: `Student ${String(index + 1).padStart(3, "0")}`,
      phone: null,
      email: null,
      instrumentId: instruments[index % instruments.length]!.id,
      recoveryMinutes: 0,
      revision: 1,
    }));
    for (let index = 0; index < students.length; index += 100) {
      await academicYear.getRepository(Student).insert(students.slice(index, index + 100));
    }

    const openingHours = Array.from({ length: 6 }, (_, index) => ({
      id: randomUUID(),
      weekday: index + 1,
      openMinute: 480,
      closeMinute: index === 5 ? 780 : 1200,
      revision: 1,
    }));
    await academicYear.getRepository(OpeningHours).insert(openingHours);

    const lessons: LessonPattern[] = [];
    let lessonNumber = 0;
    for (let dayIndex = 0; dayIndex < perDayLessonCounts.length; dayIndex += 1) {
      for (let dayLesson = 0; dayLesson < perDayLessonCounts[dayIndex]!; dayLesson += 1) {
        const classroomIndex = dayLesson % classrooms.length;
        const timeSlot = Math.floor(dayLesson / classrooms.length);
        const studentIndex = lessonNumber % students.length;
        lessons.push({
          id: randomUUID(),
          weekday: dayIndex + 1,
          startMinute: 480 + timeSlot * 60,
          endMinute: 510 + timeSlot * 60,
          studentId: students[studentIndex]!.id,
          teacherId: teachers[(timeSlot * classrooms.length + classroomIndex) % teachers.length]!.id,
          instrumentId: instruments[studentIndex % instruments.length]!.id,
          classroomId: classrooms[classroomIndex]!.id,
          status: "active",
          revision: 1,
          createdAt: new Date(),
          updatedAt: new Date(),
        });
        lessonNumber += 1;
      }
    }
    for (let index = 0; index < lessons.length; index += 50) {
      await academicYear.getRepository(LessonPattern).insert(lessons.slice(index, index + 50));
    }

    const auth = new AuthenticationService(accounts, config);
    const token = (await auth.login("benchmark-admin", "correct-horse-battery-staple")).tokens.accessToken;
    server = createServer();
    const realtime = new RealtimeHub(server, config, config.corsOrigin);
    context = new AppContext(config, accounts, auth, realtime);
    context.yearDataSource = academicYear;
    context.activeYear = year;
    server.on("request", createApp(context));

    await new Promise<void>((resolve, reject) => {
      server!.once("error", reject);
      server!.listen(0, "127.0.0.1", resolve);
    });
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Benchmark server did not bind to a TCP port.");

    const percussionStudent = students[0]!;
    const percussionInstrument = instruments[0]!;
    const query = new URLSearchParams({
      studentId: percussionStudent.id,
      teacherId: teachers[0]!.id,
      instrumentId: percussionInstrument.id,
      durationMinutes: "45",
    });
    const url = `http://127.0.0.1:${address.port}/api/v1/availability/weekly?${query}`;

    for (let index = 0; index < warmupRequests; index += 1) {
      await measureRequest(url, token);
    }
    const singleRequestMs: number[] = [];
    let result: Measurement["response"] | undefined;
    for (let index = 0; index < measuredRequests; index += 1) {
      const measurement = await measureRequest(url, token);
      singleRequestMs.push(measurement.milliseconds);
      result = measurement.response;
    }

    const concurrentStart = performance.now();
    const concurrentMeasurements = await Promise.all(
      Array.from({ length: concurrentRequests }, () => measureRequest(url, token)),
    );
    const threeRequestWallMs = performance.now() - concurrentStart;

    console.log(JSON.stringify({
      runtime: process.version,
      platform: `${os.platform()} ${os.arch()}`,
      cpu: os.cpus()[0]?.model ?? "unknown",
      fixture: {
        students: students.length,
        teachers: teachers.length,
        instruments: instruments.length,
        classrooms: classrooms.length,
        insulatedClassrooms: classrooms.filter((classroom) => classroom.isInsulated).length,
        activeWeeklyLessons: lessons.length,
        openDays: openingHours.length,
        query: "45-minute weekly availability for a percussion student",
      },
      warmupRequests,
      singleRequestMs,
      singleRequestMedianMs: [...singleRequestMs].sort((left, right) => left - right)[
        Math.floor(singleRequestMs.length / 2)
      ],
      returnedRoomWindows: result?.slots.length ?? 0,
      concurrentRequestsMs: concurrentMeasurements.map(({ milliseconds }) => milliseconds),
      concurrentWallMs: threeRequestWallMs,
    }, null, 2));
  } finally {
    if (server?.listening) await new Promise<void>((resolve) => server!.close(() => resolve()));
    if (context) await context.close();
    else {
      if (academicYear?.isInitialized) await academicYear.destroy();
      if (accounts?.isInitialized) await accounts.destroy();
    }
    await fs.rm(directory, { recursive: true, force: true });
  }
}

run().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
