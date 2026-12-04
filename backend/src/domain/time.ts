import { AppError } from "./errors.js";

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const TIME_PATTERN = /^([01]\d|2[0-3]):([0-5]\d)$/;

export function parseDate(value: string): Date {
  if (!DATE_PATTERN.test(value)) {
    throw new AppError(400, "VALIDATION_ERROR", "Date must use YYYY-MM-DD.");
  }
  const date = new Date(`${value}T00:00:00.000Z`);
  if (date.toISOString().slice(0, 10) !== value) {
    throw new AppError(400, "VALIDATION_ERROR", "Date is not a valid calendar date.");
  }
  return date;
}

export function dateKey(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export function parseTime(value: string): number {
  if (value === "24:00") return 1440;
  const match = TIME_PATTERN.exec(value);
  if (!match) {
    throw new AppError(400, "VALIDATION_ERROR", "Time must use 24-hour HH:mm format.");
  }
  return Number(match[1]) * 60 + Number(match[2]);
}

export function formatTime(minutes: number): string {
  return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
}

export function weekday(date: string): number {
  return parseDate(date).getUTCDay() || 7;
}

export function intervalsConflict(
  firstStart: number,
  firstEnd: number,
  secondStart: number,
  secondEnd: number,
  requiredGap = 6,
): boolean {
  return firstStart < secondEnd + requiredGap && secondStart < firstEnd + requiredGap;
}

export function datesBetween(start: string, end: string): string[] {
  const current = parseDate(start);
  const last = parseDate(end);
  if (current > last) {
    throw new AppError(400, "VALIDATION_ERROR", "Start date must not be after end date.");
  }
  const dates: string[] = [];
  for (let cursor = current; cursor <= last; cursor = new Date(cursor.getTime() + 86_400_000)) {
    dates.push(dateKey(cursor));
  }
  return dates;
}
