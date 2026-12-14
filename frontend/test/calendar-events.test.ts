import { describe, expect, it } from "vitest";
import { recurringLessonEvents } from "../src/utils/calendar-events";
import type { LessonPattern } from "../src/types";

function pattern(weekday: number, startTime: string, endTime: string): LessonPattern {
  return {
    id: `lesson-${weekday}`,
    weekday,
    startMinute: 600,
    endMinute: 630,
    startTime,
    endTime,
    studentId: "student-1",
    teacherId: "teacher-1",
    instrumentId: "instrument-1",
    classroomId: "classroom-1",
    status: "active",
    revision: 1,
  };
}

describe("recurring lesson calendar events", () => {
  it("maps the school's Monday-to-Sunday weekday values to weekly calendar recurrences", () => {
    const events = recurringLessonEvents(
      [pattern(1, "10:00", "10:30"), pattern(7, "23:30", "24:00")],
      () => "Allieva",
      () => "Insegnante",
      () => "Pianoforte",
      () => "Aula 1",
    );

    expect(events).toMatchObject([
      {
        id: "lesson-1",
        title: "Allieva",
        daysOfWeek: [1],
        startTime: "10:00",
        endTime: "10:30",
        extendedProps: { patternId: "lesson-1", details: ["Insegnante", "Pianoforte", "Aula 1"] },
      },
      {
        id: "lesson-7",
        daysOfWeek: [0],
        startTime: "23:30",
        endTime: "24:00",
      },
    ]);
  });
});
