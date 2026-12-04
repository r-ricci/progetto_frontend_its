import { randomUUID } from "node:crypto";
import type { EntityManager } from "typeorm";
import { AbsenceRecord, LessonPattern, RecoveryLesson, Student } from "../database/entities.js";
import { AppError } from "./errors.js";

export async function createClosureDebtForPattern(
  manager: EntityManager,
  pattern: LessonPattern,
  date: string,
): Promise<void> {
  const absences = manager.getRepository(AbsenceRecord);
  if (await absences.findOneBy({ lessonPatternId: pattern.id, date, status: "active" })) return;
  const debtMinutes = pattern.endMinute - pattern.startMinute;
  await absences.insert({
    id: randomUUID(),
    lessonPatternId: pattern.id,
    studentId: pattern.studentId,
    date,
    kind: "school-closure",
    debtMinutes,
    status: "active",
    createdAt: new Date(),
  });
  const student = await manager.getRepository(Student).findOneBy({ id: pattern.studentId });
  if (!student) throw new AppError(409, "CONFLICT", "Student linked to lesson pattern was not found.");
  student.recoveryMinutes += debtMinutes;
  student.revision += 1;
  await manager.getRepository(Student).save(student);
}

export async function createClosureOccurrences(manager: EntityManager, date: string): Promise<void> {
  const recoveries = await manager.getRepository(RecoveryLesson).findBy({ date, status: "scheduled" });
  for (const recovery of recoveries) {
    const student = await manager.getRepository(Student).findOneBy({ id: recovery.studentId });
    if (!student) throw new AppError(409, "CONFLICT", "Recovery student was not found.");
    student.recoveryMinutes += recovery.creditedMinutes;
    student.revision += 1;
    await manager.getRepository(Student).save(student);
    recovery.status = "cancelled";
    recovery.revision += 1;
    await manager.getRepository(RecoveryLesson).save(recovery);
  }
  const day = new Date(`${date}T00:00:00.000Z`).getUTCDay() || 7;
  const patterns = await manager.getRepository(LessonPattern).findBy({ weekday: day, status: "active" });
  for (const pattern of patterns) await createClosureDebtForPattern(manager, pattern, date);
}
