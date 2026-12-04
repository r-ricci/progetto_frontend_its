import type { MigrationInterface, QueryRunner } from "typeorm";

export class InitialAcademicYear1700000000001 implements MigrationInterface {
  name = "InitialAcademicYear1700000000001";

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE instruments (
        id varchar(36) PRIMARY KEY NOT NULL,
        name varchar(120) NOT NULL UNIQUE,
        noisy boolean NOT NULL DEFAULT 0,
        needsPiano boolean NOT NULL DEFAULT 0,
        revision integer NOT NULL DEFAULT 1,
        createdAt datetime NOT NULL DEFAULT (datetime('now')),
        updatedAt datetime NOT NULL DEFAULT (datetime('now'))
      )
    `);
    await queryRunner.query(`
      CREATE TABLE classrooms (
        id varchar(36) PRIMARY KEY NOT NULL,
        name varchar(120) NOT NULL UNIQUE,
        isInsulated boolean NOT NULL DEFAULT 0,
        hasPiano boolean NOT NULL DEFAULT 0,
        revision integer NOT NULL DEFAULT 1,
        createdAt datetime NOT NULL DEFAULT (datetime('now')),
        updatedAt datetime NOT NULL DEFAULT (datetime('now'))
      )
    `);
    await queryRunner.query(`
      CREATE TABLE students (
        id varchar(36) PRIMARY KEY NOT NULL,
        name varchar(160) NOT NULL,
        phone varchar,
        email varchar,
        instrumentId varchar(36) NOT NULL REFERENCES instruments(id),
        recoveryMinutes integer NOT NULL DEFAULT 0 CHECK (recoveryMinutes >= 0),
        revision integer NOT NULL DEFAULT 1,
        createdAt datetime NOT NULL DEFAULT (datetime('now')),
        updatedAt datetime NOT NULL DEFAULT (datetime('now'))
      )
    `);
    await queryRunner.query("CREATE INDEX IDX_students_name ON students(name)");
    await queryRunner.query(`
      CREATE TABLE teachers (
        id varchar(36) PRIMARY KEY NOT NULL,
        name varchar(160) NOT NULL,
        phone varchar,
        email varchar,
        revision integer NOT NULL DEFAULT 1,
        createdAt datetime NOT NULL DEFAULT (datetime('now')),
        updatedAt datetime NOT NULL DEFAULT (datetime('now'))
      )
    `);
    await queryRunner.query("CREATE INDEX IDX_teachers_name ON teachers(name)");
    await queryRunner.query(`
      CREATE TABLE school_year_settings (
        id integer PRIMARY KEY CHECK (id = 1),
        startDate varchar(10) NOT NULL,
        endDate varchar(10) NOT NULL,
        timetableCompleted boolean NOT NULL DEFAULT 0,
        timetableQuickEdit boolean NOT NULL DEFAULT 0,
        revision integer NOT NULL DEFAULT 1
      )
    `);
    await queryRunner.query(`
      CREATE TABLE opening_hours (
        id varchar(36) PRIMARY KEY NOT NULL,
        weekday integer NOT NULL UNIQUE CHECK (weekday BETWEEN 1 AND 7),
        openMinute integer NOT NULL CHECK (openMinute BETWEEN 0 AND 1439),
        closeMinute integer NOT NULL CHECK (closeMinute BETWEEN 1 AND 1440),
        revision integer NOT NULL DEFAULT 1,
        CHECK (openMinute < closeMinute)
      )
    `);
    await queryRunner.query(`
      CREATE TABLE holiday_periods (
        id varchar(36) PRIMARY KEY NOT NULL,
        label varchar(160) NOT NULL,
        startDate varchar(10) NOT NULL,
        endDate varchar(10) NOT NULL,
        revision integer NOT NULL DEFAULT 1,
        CHECK (startDate <= endDate)
      )
    `);
    await queryRunner.query("CREATE INDEX IDX_holiday_periods_dates ON holiday_periods(startDate, endDate)");
    await queryRunner.query(`
      CREATE TABLE exceptional_closures (
        id varchar(36) PRIMARY KEY NOT NULL,
        label varchar(160) NOT NULL,
        date varchar(10) NOT NULL UNIQUE,
        revision integer NOT NULL DEFAULT 1
      )
    `);
    await queryRunner.query(`
      CREATE TABLE lesson_patterns (
        id varchar(36) PRIMARY KEY NOT NULL,
        weekday integer NOT NULL CHECK (weekday BETWEEN 1 AND 7),
        startMinute integer NOT NULL CHECK (startMinute BETWEEN 0 AND 1439),
        endMinute integer NOT NULL CHECK (endMinute BETWEEN 1 AND 1440),
        studentId varchar(36) NOT NULL REFERENCES students(id),
        teacherId varchar(36) NOT NULL REFERENCES teachers(id),
        instrumentId varchar(36) NOT NULL REFERENCES instruments(id),
        classroomId varchar(36) NOT NULL REFERENCES classrooms(id),
        status varchar(16) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
        revision integer NOT NULL DEFAULT 1,
        createdAt datetime NOT NULL DEFAULT (datetime('now')),
        updatedAt datetime NOT NULL DEFAULT (datetime('now')),
        CHECK (startMinute < endMinute)
      )
    `);
    await queryRunner.query("CREATE INDEX IDX_lesson_patterns_weekday ON lesson_patterns(weekday)");
    await queryRunner.query("CREATE INDEX IDX_lesson_patterns_student ON lesson_patterns(studentId)");
    await queryRunner.query("CREATE INDEX IDX_lesson_patterns_teacher ON lesson_patterns(teacherId)");
    await queryRunner.query("CREATE INDEX IDX_lesson_patterns_classroom ON lesson_patterns(classroomId)");
    await queryRunner.query(`
      CREATE TABLE absence_records (
        id varchar(36) PRIMARY KEY NOT NULL,
        lessonPatternId varchar(36) REFERENCES lesson_patterns(id),
        studentId varchar(36) NOT NULL REFERENCES students(id),
        date varchar(10) NOT NULL,
        kind varchar(20) NOT NULL CHECK (kind IN ('student', 'teacher', 'school-closure', 'carry-forward')),
        debtMinutes integer NOT NULL CHECK (debtMinutes >= 0),
        status varchar(16) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'reversed')),
        revision integer NOT NULL DEFAULT 1,
        createdAt datetime NOT NULL DEFAULT (datetime('now'))
      )
    `);
    await queryRunner.query("CREATE INDEX IDX_absence_records_date ON absence_records(date)");
    await queryRunner.query("CREATE INDEX IDX_absence_records_student ON absence_records(studentId)");
    await queryRunner.query("CREATE UNIQUE INDEX IDX_absence_records_active_pattern_date ON absence_records(lessonPatternId, date) WHERE status = 'active' AND lessonPatternId IS NOT NULL");
    await queryRunner.query("CREATE UNIQUE INDEX IDX_absence_records_carry_forward ON absence_records(studentId) WHERE kind = 'carry-forward'");
    await queryRunner.query(`
      CREATE TABLE recovery_lessons (
        id varchar(36) PRIMARY KEY NOT NULL,
        absenceRecordId varchar(36) NOT NULL REFERENCES absence_records(id),
        studentId varchar(36) NOT NULL REFERENCES students(id),
        teacherId varchar(36) NOT NULL REFERENCES teachers(id),
        instrumentId varchar(36) NOT NULL REFERENCES instruments(id),
        classroomId varchar(36) NOT NULL REFERENCES classrooms(id),
        date varchar(10) NOT NULL,
        startMinute integer NOT NULL CHECK (startMinute BETWEEN 0 AND 1439),
        endMinute integer NOT NULL CHECK (endMinute BETWEEN 1 AND 1440),
        durationMinutes integer NOT NULL CHECK (durationMinutes > 0),
        creditedMinutes integer NOT NULL DEFAULT 0 CHECK (creditedMinutes >= 0),
        status varchar(16) NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled', 'skipped', 'cancelled')),
        skippedBy varchar(16) CHECK (skippedBy IN ('student', 'teacher')),
        revision integer NOT NULL DEFAULT 1,
        createdAt datetime NOT NULL DEFAULT (datetime('now')),
        updatedAt datetime NOT NULL DEFAULT (datetime('now')),
        CHECK (startMinute < endMinute),
        CHECK (durationMinutes = endMinute - startMinute)
      )
    `);
    await queryRunner.query("CREATE INDEX IDX_recovery_lessons_absence ON recovery_lessons(absenceRecordId)");
    await queryRunner.query("CREATE INDEX IDX_recovery_lessons_date ON recovery_lessons(date)");
    await queryRunner.query("CREATE INDEX IDX_recovery_lessons_student ON recovery_lessons(studentId)");
    await queryRunner.query("CREATE INDEX IDX_recovery_lessons_teacher ON recovery_lessons(teacherId)");
    await queryRunner.query("CREATE INDEX IDX_recovery_lessons_classroom ON recovery_lessons(classroomId)");
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query("DROP TABLE recovery_lessons");
    await queryRunner.query("DROP TABLE absence_records");
    await queryRunner.query("DROP TABLE lesson_patterns");
    await queryRunner.query("DROP TABLE exceptional_closures");
    await queryRunner.query("DROP TABLE holiday_periods");
    await queryRunner.query("DROP TABLE opening_hours");
    await queryRunner.query("DROP TABLE school_year_settings");
    await queryRunner.query("DROP TABLE teachers");
    await queryRunner.query("DROP TABLE students");
    await queryRunner.query("DROP TABLE classrooms");
    await queryRunner.query("DROP TABLE instruments");
  }
}
