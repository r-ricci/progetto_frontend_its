export interface AdminAccount {
  id: string;
  username: string;
}

export interface Tokens {
  accessToken: string;
  refreshToken: string;
}

export interface VersionedRecord {
  id: string;
  revision: number;
}

export interface Student extends VersionedRecord {
  name: string;
  phone: string | null;
  email: string | null;
  instrumentId: string;
  recoveryMinutes: number;
}

export interface Teacher extends VersionedRecord {
  name: string;
  phone: string | null;
  email: string | null;
}

export interface Instrument extends VersionedRecord {
  name: string;
  noisy: boolean;
  needsPiano: boolean;
}

export interface Classroom extends VersionedRecord {
  name: string;
  isInsulated: boolean;
  hasPiano: boolean;
}

export interface SchoolYearSettings {
  id: number;
  startDate: string;
  endDate: string;
  timetableCompleted: boolean;
  timetableQuickEdit: boolean;
  revision: number;
}

export interface OpeningHours extends VersionedRecord {
  weekday: number;
  openMinute: number;
  closeMinute: number;
}

export interface HolidayPeriod extends VersionedRecord {
  label: string;
  startDate: string;
  endDate: string;
}

export interface ExceptionalClosure extends VersionedRecord {
  label: string;
  date: string;
}

export interface LessonPattern extends VersionedRecord {
  weekday: number;
  startMinute: number;
  endMinute: number;
  startTime: string;
  endTime: string;
  studentId: string;
  teacherId: string;
  instrumentId: string;
  classroomId: string;
  status: "active" | "archived";
}

export interface AbsenceRecord extends VersionedRecord {
  lessonPatternId: string | null;
  studentId: string;
  date: string;
  kind: "student" | "teacher" | "school-closure" | "carry-forward";
  debtMinutes: number;
  status: "active" | "reversed";
}

export interface RecoveryLesson extends VersionedRecord {
  absenceRecordId: string;
  studentId: string;
  teacherId: string;
  instrumentId: string;
  classroomId: string;
  date: string;
  startMinute: number;
  endMinute: number;
  durationMinutes: number;
  creditedMinutes: number;
  status: "scheduled" | "skipped" | "cancelled";
  skippedBy: "student" | "teacher" | null;
}

export interface YearRegistry {
  year: string;
  status: "active" | "archived";
  createdAt: string;
}

export interface YearConfirmations {
  targetYear: string;
  exists: boolean;
  timetableCompleted: boolean;
  completionConfirmations: number;
  completionConfirmedByCurrentAdmin: boolean;
  deletionConfirmations: number;
  deletionConfirmedByCurrentAdmin: boolean;
}

export interface AvailabilitySlot {
  classroomId: string;
  earliestStart: string;
  latestStart: string;
  weekday?: number;
}

export interface ChangeEvent {
  type: "changed";
  resource: string;
  id?: string;
  revision?: number;
}
