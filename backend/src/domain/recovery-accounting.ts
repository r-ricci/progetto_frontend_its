import { type EntityManager } from "typeorm";
import { AbsenceRecord, RecoveryLesson, Student } from "../database/entities.js";
import { AppError } from "./errors.js";

export async function reverseAbsence(
  manager: EntityManager,
  absence: AbsenceRecord,
): Promise<void> {
  if (absence.status !== "active") return;
  const recoveries = await manager.getRepository(RecoveryLesson).findBy({
    absenceRecordId: absence.id,
    status: "scheduled",
  });
  for (const recovery of recoveries) {
    const student = await manager.getRepository(Student).findOneBy({ id: recovery.studentId });
    if (!student) throw new AppError(409, "CONFLICT", "Recovery student is missing.");
    student.recoveryMinutes += recovery.creditedMinutes;
    student.revision += 1;
    await manager.getRepository(Student).save(student);
    recovery.status = "cancelled";
    recovery.revision += 1;
    await manager.getRepository(RecoveryLesson).save(recovery);
  }
  if (absence.debtMinutes > 0) {
    const student = await manager.getRepository(Student).findOneBy({ id: absence.studentId });
    if (!student || student.recoveryMinutes < absence.debtMinutes) {
      throw new AppError(409, "CONFLICT", "The absence debt cannot be reversed without changing the student's balance below zero.");
    }
    student.recoveryMinutes -= absence.debtMinutes;
    student.revision += 1;
    await manager.getRepository(Student).save(student);
  }
  absence.status = "reversed";
  await manager.getRepository(AbsenceRecord).save(absence);
}
