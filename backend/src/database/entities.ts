import { EntitySchema } from "typeorm";

export class AdminAccount {
  id!: string;
  username!: string;
  passwordHash!: string;
  createdAt!: Date;
}

export class RefreshSession {
  id!: string;
  accountId!: string;
  tokenHash!: string;
  expiresAt!: Date;
  createdAt!: Date;
}

export class YearRegistry {
  year!: string;
  databasePath!: string;
  status!: "active" | "archived";
  createdAt!: Date;
}

export class AdminOperation {
  id!: string;
  kind!: "complete-timetable" | "delete-year-database";
  targetYear!: string;
  confirmedBy!: string;
  createdAt!: Date;
}

export class Student {
  id!: string;
  name!: string;
  phone!: string | null;
  email!: string | null;
  instrumentId!: string;
  recoveryMinutes!: number;
  revision!: number;
  createdAt!: Date;
  updatedAt!: Date;
}

export class Teacher {
  id!: string;
  name!: string;
  phone!: string | null;
  email!: string | null;
  revision!: number;
  createdAt!: Date;
  updatedAt!: Date;
}

export class Instrument {
  id!: string;
  name!: string;
  noisy!: boolean;
  needsPiano!: boolean;
  revision!: number;
  createdAt!: Date;
  updatedAt!: Date;
}

export class Classroom {
  id!: string;
  name!: string;
  isInsulated!: boolean;
  hasPiano!: boolean;
  revision!: number;
  createdAt!: Date;
  updatedAt!: Date;
}

export class SchoolYearSettings {
  id!: number;
  startDate!: string;
  endDate!: string;
  timetableCompleted!: boolean;
  timetableQuickEdit!: boolean;
  revision!: number;
}

export class OpeningHours {
  id!: string;
  weekday!: number;
  openMinute!: number;
  closeMinute!: number;
  revision!: number;
}

export class HolidayPeriod {
  id!: string;
  label!: string;
  startDate!: string;
  endDate!: string;
  revision!: number;
}

export class ExceptionalClosure {
  id!: string;
  label!: string;
  date!: string;
  revision!: number;
}

export class LessonPattern {
  id!: string;
  weekday!: number;
  startMinute!: number;
  endMinute!: number;
  studentId!: string;
  teacherId!: string;
  instrumentId!: string;
  classroomId!: string;
  status!: "active" | "archived";
  revision!: number;
  createdAt!: Date;
  updatedAt!: Date;
}

export class AbsenceRecord {
  id!: string;
  lessonPatternId!: string | null;
  studentId!: string;
  date!: string;
  kind!: "student" | "teacher" | "school-closure" | "carry-forward";
  debtMinutes!: number;
  status!: "active" | "reversed";
  revision!: number;
  createdAt!: Date;
}

export class RecoveryLesson {
  id!: string;
  absenceRecordId!: string;
  studentId!: string;
  teacherId!: string;
  instrumentId!: string;
  classroomId!: string;
  date!: string;
  startMinute!: number;
  endMinute!: number;
  durationMinutes!: number;
  creditedMinutes!: number;
  status!: "scheduled" | "skipped" | "cancelled";
  skippedBy!: "student" | "teacher" | null;
  revision!: number;
  createdAt!: Date;
  updatedAt!: Date;
}

const uuid = { type: "varchar", length: 36, primary: true, generated: "uuid" } as const;
const dateTime = { type: "datetime", createDate: true } as const;
const updatedDateTime = { type: "datetime", updateDate: true } as const;
const nullableText = { type: "varchar", nullable: true } as const;
const bool = { type: "boolean", default: false } as const;

export const AdminAccountSchema = new EntitySchema<AdminAccount>({
  name: "AdminAccount",
  target: AdminAccount,
  tableName: "admin_accounts",
  columns: {
    id: uuid,
    username: { type: "varchar", length: 80, unique: true },
    passwordHash: { type: "varchar", length: 255 },
    createdAt: dateTime,
  },
});

export const RefreshSessionSchema = new EntitySchema<RefreshSession>({
  name: "RefreshSession",
  target: RefreshSession,
  tableName: "refresh_sessions",
  columns: {
    id: uuid,
    accountId: { type: "varchar", length: 36 },
    tokenHash: { type: "varchar", length: 64, unique: true },
    expiresAt: { type: "datetime" },
    createdAt: dateTime,
  },
  indices: [{ columns: ["accountId"] }, { columns: ["expiresAt"] }],
});

export const YearRegistrySchema = new EntitySchema<YearRegistry>({
  name: "YearRegistry",
  target: YearRegistry,
  tableName: "year_registry",
  columns: {
    year: { type: "varchar", length: 9, primary: true },
    databasePath: { type: "varchar", length: 1024, unique: true },
    status: { type: "varchar", length: 16 },
    createdAt: dateTime,
  },
  indices: [{ columns: ["status"] }],
});

export const AdminOperationSchema = new EntitySchema<AdminOperation>({
  name: "AdminOperation",
  target: AdminOperation,
  tableName: "admin_operations",
  columns: {
    id: uuid,
    kind: { type: "varchar", length: 40 },
    targetYear: { type: "varchar", length: 9 },
    confirmedBy: { type: "varchar", length: 36 },
    createdAt: dateTime,
  },
  indices: [{ columns: ["kind", "targetYear", "confirmedBy"], unique: true }],
});

export const StudentSchema = new EntitySchema<Student>({
  name: "Student",
  target: Student,
  tableName: "students",
  columns: {
    id: uuid,
    name: { type: "varchar", length: 160 },
    phone: nullableText,
    email: nullableText,
    instrumentId: { type: "varchar", length: 36 },
    recoveryMinutes: { type: "integer", default: 0 },
    revision: { type: "integer", default: 1 },
    createdAt: dateTime,
    updatedAt: updatedDateTime,
  },
  indices: [{ columns: ["name"] }, { columns: ["instrumentId"] }],
});

export const TeacherSchema = new EntitySchema<Teacher>({
  name: "Teacher",
  target: Teacher,
  tableName: "teachers",
  columns: {
    id: uuid,
    name: { type: "varchar", length: 160 },
    phone: nullableText,
    email: nullableText,
    revision: { type: "integer", default: 1 },
    createdAt: dateTime,
    updatedAt: updatedDateTime,
  },
  indices: [{ columns: ["name"] }],
});

export const InstrumentSchema = new EntitySchema<Instrument>({
  name: "Instrument",
  target: Instrument,
  tableName: "instruments",
  columns: {
    id: uuid,
    name: { type: "varchar", length: 120, unique: true },
    noisy: bool,
    needsPiano: bool,
    revision: { type: "integer", default: 1 },
    createdAt: dateTime,
    updatedAt: updatedDateTime,
  },
});

export const ClassroomSchema = new EntitySchema<Classroom>({
  name: "Classroom",
  target: Classroom,
  tableName: "classrooms",
  columns: {
    id: uuid,
    name: { type: "varchar", length: 120, unique: true },
    isInsulated: bool,
    hasPiano: bool,
    revision: { type: "integer", default: 1 },
    createdAt: dateTime,
    updatedAt: updatedDateTime,
  },
});

export const SchoolYearSettingsSchema = new EntitySchema<SchoolYearSettings>({
  name: "SchoolYearSettings",
  target: SchoolYearSettings,
  tableName: "school_year_settings",
  columns: {
    id: { type: "integer", primary: true },
    startDate: { type: "varchar", length: 10 },
    endDate: { type: "varchar", length: 10 },
    timetableCompleted: { type: "boolean", default: false },
    timetableQuickEdit: { type: "boolean", default: false },
    revision: { type: "integer", default: 1 },
  },
});

export const OpeningHoursSchema = new EntitySchema<OpeningHours>({
  name: "OpeningHours",
  target: OpeningHours,
  tableName: "opening_hours",
  columns: {
    id: uuid,
    weekday: { type: "integer", unique: true },
    openMinute: { type: "integer" },
    closeMinute: { type: "integer" },
    revision: { type: "integer", default: 1 },
  },
});

export const HolidayPeriodSchema = new EntitySchema<HolidayPeriod>({
  name: "HolidayPeriod",
  target: HolidayPeriod,
  tableName: "holiday_periods",
  columns: {
    id: uuid,
    label: { type: "varchar", length: 160 },
    startDate: { type: "varchar", length: 10 },
    endDate: { type: "varchar", length: 10 },
    revision: { type: "integer", default: 1 },
  },
  indices: [{ columns: ["startDate", "endDate"] }],
});

export const ExceptionalClosureSchema = new EntitySchema<ExceptionalClosure>({
  name: "ExceptionalClosure",
  target: ExceptionalClosure,
  tableName: "exceptional_closures",
  columns: {
    id: uuid,
    label: { type: "varchar", length: 160 },
    date: { type: "varchar", length: 10, unique: true },
    revision: { type: "integer", default: 1 },
  },
});

export const LessonPatternSchema = new EntitySchema<LessonPattern>({
  name: "LessonPattern",
  target: LessonPattern,
  tableName: "lesson_patterns",
  columns: {
    id: uuid,
    weekday: { type: "integer" },
    startMinute: { type: "integer" },
    endMinute: { type: "integer" },
    studentId: { type: "varchar", length: 36 },
    teacherId: { type: "varchar", length: 36 },
    instrumentId: { type: "varchar", length: 36 },
    classroomId: { type: "varchar", length: 36 },
    status: { type: "varchar", length: 16, default: "active" },
    revision: { type: "integer", default: 1 },
    createdAt: dateTime,
    updatedAt: updatedDateTime,
  },
  indices: [
    { columns: ["weekday"] },
    { columns: ["studentId"] },
    { columns: ["teacherId"] },
    { columns: ["classroomId"] },
  ],
});

export const AbsenceRecordSchema = new EntitySchema<AbsenceRecord>({
  name: "AbsenceRecord",
  target: AbsenceRecord,
  tableName: "absence_records",
  columns: {
    id: uuid,
    lessonPatternId: { type: "varchar", length: 36, nullable: true },
    studentId: { type: "varchar", length: 36 },
    date: { type: "varchar", length: 10 },
    kind: { type: "varchar", length: 20 },
    debtMinutes: { type: "integer" },
    status: { type: "varchar", length: 16, default: "active" },
    revision: { type: "integer", default: 1 },
    createdAt: dateTime,
  },
  indices: [{ columns: ["lessonPatternId", "date"] }, { columns: ["date"] }, { columns: ["studentId"] }],
});

export const RecoveryLessonSchema = new EntitySchema<RecoveryLesson>({
  name: "RecoveryLesson",
  target: RecoveryLesson,
  tableName: "recovery_lessons",
  columns: {
    id: uuid,
    absenceRecordId: { type: "varchar", length: 36 },
    studentId: { type: "varchar", length: 36 },
    teacherId: { type: "varchar", length: 36 },
    instrumentId: { type: "varchar", length: 36 },
    classroomId: { type: "varchar", length: 36 },
    date: { type: "varchar", length: 10 },
    startMinute: { type: "integer" },
    endMinute: { type: "integer" },
    durationMinutes: { type: "integer" },
    creditedMinutes: { type: "integer", default: 0 },
    status: { type: "varchar", length: 16, default: "scheduled" },
    skippedBy: { type: "varchar", length: 16, nullable: true },
    revision: { type: "integer", default: 1 },
    createdAt: dateTime,
    updatedAt: updatedDateTime,
  },
  indices: [
    { columns: ["absenceRecordId"] },
    { columns: ["date"] },
    { columns: ["studentId"] },
    { columns: ["teacherId"] },
    { columns: ["classroomId"] },
  ],
});

export const accountEntities = [
  AdminAccountSchema,
  RefreshSessionSchema,
  YearRegistrySchema,
  AdminOperationSchema,
];

export const yearEntities = [
  StudentSchema,
  TeacherSchema,
  InstrumentSchema,
  ClassroomSchema,
  SchoolYearSettingsSchema,
  OpeningHoursSchema,
  HolidayPeriodSchema,
  ExceptionalClosureSchema,
  LessonPatternSchema,
  AbsenceRecordSchema,
  RecoveryLessonSchema,
];
