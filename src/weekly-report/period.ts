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

function previousWorkday(value: string, calendar: WorkCalendar): string {
  let date = value;
  for (let count = 0; count < 370; count++) {
    if (isWorkday(date, calendar)) return date;
    date = shift(date, -1);
  }
  throw new Error("Unable to find a workday in the configured calendar");
}

function workdaysEndingAt(end: string, calendar: WorkCalendar, count: number): string[] {
  const result: string[] = [];
  let date = end;
  for (let scanned = 0; scanned < 370 && result.length < count; scanned++) {
    if (isWorkday(date, calendar)) result.unshift(date);
    date = shift(date, -1);
  }
  if (result.length !== count) throw new Error("Configured calendar does not contain enough workdays");
  return result;
}

export function reportPeriods(now: string, calendar: WorkCalendar): { current: WeeklyReportPeriod; previous: WeeklyReportPeriod } {
  const effectiveEnd = previousWorkday(validDate(now), calendar);
  const currentDays = workdaysEndingAt(effectiveEnd, calendar, 5);
  const previousEnd = shift(currentDays[0]!, -1);
  const previousDays = workdaysEndingAt(previousEnd, calendar, 5);
  return {
    current: { start: currentDays[0]!, end: currentDays.at(-1)!, workdays: currentDays },
    previous: { start: previousDays[0]!, end: previousDays.at(-1)!, workdays: previousDays },
  };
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
