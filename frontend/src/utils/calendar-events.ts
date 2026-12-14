import type { EventInput } from "@fullcalendar/core";
import type { LessonPattern } from "../types";

export function recurringLessonEvents(
  patterns: LessonPattern[],
  studentName: (id: string) => string,
  teacherName: (id: string) => string,
  instrumentName: (id: string) => string,
  classroomName: (id: string) => string,
): EventInput[] {
  return patterns.map((pattern) => ({
    id: pattern.id,
    title: studentName(pattern.studentId),
    daysOfWeek: [pattern.weekday % 7],
    startTime: pattern.startTime,
    endTime: pattern.endTime,
    extendedProps: {
      patternId: pattern.id,
      details: [
        teacherName(pattern.teacherId),
        instrumentName(pattern.instrumentId),
        classroomName(pattern.classroomId),
      ],
    },
    display: "block",
    classNames: ["school-lesson-event"],
  }));
}
