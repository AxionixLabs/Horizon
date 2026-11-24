import { isWorkday, type WorkCalendar } from "../integrations/work-calendar.js";
import type { WeeklyReportPeriod } from "./types.js";

const DAY_MS = 86_400_000;

function validDate(value: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) !== value) {
    throw new Error("Invalid report date");
  }
  return value;
}

function shift(value: string, days: number): string {
  return new Date(new Date(`${validDate(value)}T00:00:00Z`).getTime() + days * DAY_MS).toISOString().slice(0, 10);
}

function weekStart(value: string): string {
  const day = new Date(`${validDate(value)}T00:00:00Z`).getUTCDay();
  return shift(value, -((day + 6) % 7));
}

/** A natural week includes Saturday/Sunday workdays assigned by the calendar. */
export function lastWorkdayOfWeek(value: string, calendar: WorkCalendar): string | undefined {
  const start = weekStart(value);
  for (let offset = 6; offset >= 0; offset--) {
    const date = shift(start, offset);
    if (isWorkday(date, calendar)) return date;
  }
  return undefined;
}

export function reportPeriods(now: string, calendar: WorkCalendar): { current: WeeklyReportPeriod; previous: WeeklyReportPeriod } {
  const periods: WeeklyReportPeriod[] = [];
  const start = weekStart(now);
  for (let weeks = 0; weeks < 54 && periods.length < 2; weeks++) {
    const monday = shift(start, -7 * weeks);
    const workdays = Array.from({ length: 7 }, (_, offset) => shift(monday, offset))
      .filter(date => isWorkday(date, calendar));
    if (workdays.length) periods.push({ start: workdays[0]!, end: workdays.at(-1)!, workdays });
  }
  if (periods.length < 2) throw new Error("Unable to find report weeks in the configured calendar");
  return { current: periods[0]!, previous: periods[1]! };
}

export function nextWorkWeekLastDay(end: string, calendar: WorkCalendar): string {
  const current = validDate(end);
  const day = new Date(`${current}T00:00:00Z`).getUTCDay();
  const daysToMonday = day === 0 ? 1 : 8 - day;
  let last = "";
  for (let offset = 0; offset < 7; offset++) {
    const candidate = shift(current, daysToMonday + offset);
    if (isWorkday(candidate, calendar)) last = candidate;
  }
  if (!last) throw new Error("Unable to find a workday in the next report week");
  return last;
}
