import type { EntityManager } from "typeorm";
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
import { AppError } from "../domain/errors.js";
import { intervalsConflict } from "../domain/time.js";

export interface PatternInput {
  weekday: number;
  startMinute: number;
  endMinute: number;
  studentId: string;
  teacherId: string;
  instrumentId: string;
  classroomId: string;
}

export interface OccupiedInterval {
  startMinute: number;
  endMinute: number;
  studentId: string;
  teacherId: string;
  classroomId: string;
  sourceId: string;
}

export async function assertPatternValid(
  manager: EntityManager,
  input: PatternInput,
  ignoredId?: string,
): Promise<void> {
  if (input.startMinute >= input.endMinute) {
    throw new AppError(400, "VALIDATION_ERROR", "Lesson end time must be after its start time.");
  }
  const [settings, openingHours, student, teacher, instrument, classroom] = await Promise.all([
    manager.getRepository(SchoolYearSettings).findOneBy({ id: 1 }),
    manager.getRepository(OpeningHours).findOneBy({ weekday: input.weekday }),
    manager.getRepository(Student).findOneBy({ id: input.studentId }),
    manager.getRepository(Teacher).findOneBy({ id: input.teacherId }),
    manager.getRepository(Instrument).findOneBy({ id: input.instrumentId }),
    manager.getRepository(Classroom).findOneBy({ id: input.classroomId }),
  ]);
  if (!settings) throw new AppError(503, "SERVICE_UNAVAILABLE", "Academic-year settings are not initialized.");
  if (settings.timetableCompleted) throw new AppError(409, "CONFLICT", "The timetable has been marked complete.");
  if (!openingHours) throw new AppError(409, "CONFLICT", "The weekday has no configured opening hours.");
  if (input.startMinute < openingHours.openMinute || input.endMinute > openingHours.closeMinute) {
    throw new AppError(409, "CONFLICT", "Lesson must fit within the weekday's opening hours.");
  }
  if (!student || !teacher || !instrument || !classroom) {
    throw new AppError(400, "VALIDATION_ERROR", "Student, teacher, instrument, and classroom must exist.");
  }
  if (student.instrumentId && student.instrumentId !== instrument.id) {
    throw new AppError(409, "CONFLICT", "Lesson instrument must match the student's instrument.");
  }
  if (instrument.noisy && !classroom.isInsulated) {
    throw new AppError(409, "CONFLICT", "Noisy instruments require an insulated classroom.");
  }
  if (instrument.needsPiano && !classroom.hasPiano) {
    throw new AppError(409, "CONFLICT", "This instrument requires a classroom with a piano.");
  }

  const patterns = await manager.getRepository(LessonPattern).findBy({ weekday: input.weekday, status: "active" });
  for (const other of patterns) {
    if (other.id === ignoredId) continue;
    const sameResource = other.studentId === input.studentId
      || other.teacherId === input.teacherId
      || other.classroomId === input.classroomId;
    if (sameResource && intervalsConflict(input.startMinute, input.endMinute, other.startMinute, other.endMinute)) {
      throw new AppError(409, "CONFLICT", "This lesson overlaps another weekly lesson or violates the six-minute break.", {
        lessonPatternId: other.id,
      });
    }
  }

  const recoveryLessons = await manager.getRepository(RecoveryLesson).findBy({ status: "scheduled" });
  for (const recovery of recoveryLessons) {
    if (new Date(`${recovery.date}T00:00:00Z`).getUTCDay() !== input.weekday % 7) continue;
    const source = await manager.getRepository(AbsenceRecord).findOneBy({ id: recovery.absenceRecordId });
    if (ignoredId && source?.lessonPatternId === ignoredId) continue;
    if (
      recovery.studentId === input.studentId
      || recovery.teacherId === input.teacherId
      || recovery.classroomId === input.classroomId
    ) {
      if (intervalsConflict(input.startMinute, input.endMinute, recovery.startMinute, recovery.endMinute)) {
        throw new AppError(409, "CONFLICT", "This lesson conflicts with a scheduled recovery.", {
          recoveryLessonId: recovery.id,
        });
      }
    }
  }
}

export async function occupiedOnDate(
  manager: EntityManager,
  date: string,
  studentId: string,
  teacherId: string,
  classroomId: string,
): Promise<OccupiedInterval[]> {
  const day = new Date(`${date}T00:00:00.000Z`).getUTCDay() || 7;
  const [patterns, absences, recoveries] = await Promise.all([
    manager.getRepository(LessonPattern).findBy({ weekday: day, status: "active" }),
    manager.getRepository(AbsenceRecord).findBy({ date, status: "active" }),
    manager.getRepository(RecoveryLesson).findBy({ date, status: "scheduled" }),
  ]);
  const canceledPatternIds = new Set(absences.map((absence) => absence.lessonPatternId).filter(Boolean));
  const occupied: OccupiedInterval[] = [];
  for (const pattern of patterns) {
    if (canceledPatternIds.has(pattern.id)) continue;
    if (
      pattern.studentId === studentId
      || pattern.teacherId === teacherId
      || pattern.classroomId === classroomId
    ) {
      occupied.push({
        startMinute: pattern.startMinute,
        endMinute: pattern.endMinute,
        studentId: pattern.studentId,
        teacherId: pattern.teacherId,
        classroomId: pattern.classroomId,
        sourceId: pattern.id,
      });
    }
  }
  for (const recovery of recoveries) {
    if (
      recovery.studentId === studentId
      || recovery.teacherId === teacherId
      || recovery.classroomId === classroomId
    ) {
      occupied.push({
        startMinute: recovery.startMinute,
        endMinute: recovery.endMinute,
        studentId: recovery.studentId,
        teacherId: recovery.teacherId,
        classroomId: recovery.classroomId,
        sourceId: recovery.id,
      });
    }
  }
  return occupied;
}

export async function assertDateAvailable(manager: EntityManager, date: string): Promise<OpeningHours> {
  const settings = await manager.getRepository(SchoolYearSettings).findOneBy({ id: 1 });
  if (!settings || date < settings.startDate || date > settings.endDate) {
    throw new AppError(400, "VALIDATION_ERROR", "Date must be inside the academic year.");
  }
  const [holiday, closure] = await Promise.all([
    manager.getRepository(HolidayPeriod).createQueryBuilder("holiday")
      .where("holiday.startDate <= :date AND holiday.endDate >= :date", { date }).getCount(),
    manager.getRepository(ExceptionalClosure).countBy({ date }),
  ]);
  if (holiday || closure) throw new AppError(409, "CONFLICT", "The school is closed on this date.");
  const day = new Date(`${date}T00:00:00.000Z`).getUTCDay() || 7;
  const hours = await manager.getRepository(OpeningHours).findOneBy({ weekday: day });
  if (!hours) throw new AppError(409, "CONFLICT", "The school is closed on this weekday.");
  return hours;
}
