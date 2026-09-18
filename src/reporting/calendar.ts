import { readFile } from "node:fs/promises";

export interface WorkCalendar {
  years: number[];
  holidays: string[];
  workdays: string[];
}

// 国办发明电〔2025〕7号（包含放假调休的完整区间）。
// https://www.gov.cn/zhengce/zhengceku/202511/content_7047091.htm
export const CHINA_CALENDAR: WorkCalendar = {
  years: [2026],
  holidays: [
    "2026-01-01", "2026-01-02", "2026-01-03",
    "2026-02-15", "2026-02-16", "2026-02-17", "2026-02-18", "2026-02-19",
    "2026-02-20", "2026-02-21", "2026-02-22", "2026-02-23",
    "2026-04-04", "2026-04-05", "2026-04-06",
    "2026-05-01", "2026-05-02", "2026-05-03", "2026-05-04", "2026-05-05",
    "2026-06-19", "2026-06-20", "2026-06-21",
    "2026-09-25", "2026-09-26", "2026-09-27",
    "2026-10-01", "2026-10-02", "2026-10-03", "2026-10-04", "2026-10-05", "2026-10-06", "2026-10-07",
  ],
  workdays: ["2026-01-04", "2026-02-14", "2026-02-28", "2026-05-09", "2026-09-20", "2026-10-10"],
};

export function shanghaiDateTime(date: Date): string {
  return new Date(date.getTime() + 8 * 60 * 60 * 1000).toISOString().slice(0, 19);
}

export function isWorkday(date: string, calendar = CHINA_CALENDAR): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || new Date(date).toISOString().slice(0, 10) !== date) {
    throw new Error("Invalid calendar date");
  }
  if (!calendar.years.includes(Number(date.slice(0, 4)))) {
    throw new Error(`Workday calendar does not cover ${date.slice(0, 4)}; update QA_REPORT_CALENDAR_FILE`);
  }
  if (calendar.holidays.includes(date)) return false;
  if (calendar.workdays.includes(date)) return true;
  const day = new Date(date).getUTCDay();
  return day !== 0 && day !== 6;
}

export async function loadCalendar(path?: string): Promise<WorkCalendar> {
  if (!path) return CHINA_CALENDAR;
  const value: unknown = JSON.parse(await readFile(path, "utf8"));
  const calendar = value as WorkCalendar | null;
  if (!calendar || !Array.isArray(calendar.years) || !calendar.years.length
    || !calendar.years.every((year) => Number.isInteger(year) && year >= 2026 && year <= 2100)
    || !Array.isArray(calendar.holidays) || !Array.isArray(calendar.workdays)) {
    throw new Error("Invalid workday calendar: expected years, holidays and workdays arrays");
  }
  for (const date of [...calendar.holidays, ...calendar.workdays]) {
    if (typeof date !== "string") throw new Error("Invalid calendar date");
    isWorkday(date, calendar);
    if (calendar.holidays.includes(date) && calendar.workdays.includes(date)) {
      throw new Error(`Conflicting calendar date: ${date}`);
    }
  }
  return calendar;
}
