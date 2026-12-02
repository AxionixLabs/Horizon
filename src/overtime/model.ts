import type { OvertimeRecord, OvertimeFilter, Period, TimeResult } from "./types.js";

export const PAGE_SIZE = 20;
export const MIN_YEAR = 1900;
export const MAX_YEAR = 9999;
export const MIN_OVERTIME_MINUTES = 60;
export const FIXED_REST = Object.freeze({ start: 18 * 60 + 15, end: 18 * 60 + 45, label: "18:15—18:45" });

// Use actual overlap, including the next day's window for overnight periods.
function fixedRestMinutes(intervals: { start: number; end: number }[]) {
  let total = 0;
  for (const { start, end } of intervals) {
    for (let day = Math.floor(start / 1440); day <= Math.floor(end / 1440); day++) {
      total += Math.max(0, Math.min(end, day * 1440 + FIXED_REST.end) - Math.max(start, day * 1440 + FIXED_REST.start));
    }
  }
  return total;
}
export function validDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T12:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value && Number(value.slice(0, 4)) >= MIN_YEAR;
}
export function minutes(value: string) {
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) return null;
  return Number(value.slice(0, 2)) * 60 + Number(value.slice(3));
}
export function timeResult(periods: readonly Period[], rest = 0): TimeResult {
  if (!Number.isInteger(rest) || rest < 0) return { error: "休息时间请输入不小于 0 的整数分钟" };
  const intervals: { start: number; end: number }[] = [];
  for (const period of periods) {
    if (!period.start && !period.end) continue;
    const start = minutes(period.start), endMinute = minutes(period.end);
    if (start === null || endMinute === null) return { error: "请补全每段时间的开始和结束时间" };
    const end = endMinute + (period.nextDay ? 1440 : 0);
    if (end <= start) return { error: "结束时间需晚于开始时间；跨午夜请勾选“次日”" };
    if (end - start > 1440) return { error: "单段时间不能超过 24 小时，请按日期分开记录" };
    intervals.push({ start, end });
  }
  intervals.sort((a, b) => a.start - b.start);
  if (intervals.some((item, i) => i && item.start < intervals[i - 1]!.end)) return { error: "加班时段有重叠，请调整后保存" };
  const gross = intervals.reduce((sum, item) => sum + item.end - item.start, 0);
  const automaticRestMinutes = fixedRestMinutes(intervals), available = gross - automaticRestMinutes;
  if (rest > available || (available > 0 && rest === available)) return { error: "额外休息时间需小于扣除固定休息后的时长" };
  return { minutes: intervals.length ? available - rest : null, intervals, automaticRestMinutes, restMinutes: automaticRestMinutes + rest };
}
export function periodFromDuration(start: string, duration: number, rest = 0): Period | null {
  const from = minutes(start);
  if (from === null || !Number.isInteger(duration) || duration <= 0 || duration > 1440 || !Number.isInteger(rest) || rest < 0) return null;
  let until = from + duration + rest;
  // Extend the end until the requested net duration includes all crossed rest windows.
  while (until - from <= 1440) {
    const adjusted = from + duration + rest + fixedRestMinutes([{ start: from, end: until }]);
    if (adjusted === until) {
      const end = until % 1440;
      return { start, end: `${String(Math.floor(end / 60)).padStart(2, "0")}:${String(end % 60).padStart(2, "0")}`, nextDay: until >= 1440 };
    }
    until = adjusted;
  }
  return null;
}
export function minimumDurationError(value: number | null | undefined) {
  return value != null && value < MIN_OVERTIME_MINUTES ? `净加班仅 ${value} 分钟，不足 1 小时，无效且无法保存` : null;
}
export function complete(record: OvertimeRecord) { return Boolean(record.content.trim() && (timeResult(record.periods, record.rest).minutes ?? 0) >= MIN_OVERTIME_MINUTES); }
export function countedMinutes(record: OvertimeRecord) { return complete(record) ? (timeResult(record.periods, record.rest).minutes ?? 0) : 0; }
export function hours(value: number | null | undefined) { return value == null ? "—" : (value / 60).toFixed(1); }
export function durationLabel(value: number | null | undefined) { return value == null ? "未填写时段" : `${Math.floor(value / 60)} 小时${value % 60 ? ` ${value % 60} 分钟` : ""}`; }
export function summarize(records: readonly OvertimeRecord[]) { return { minutes: records.reduce((sum, record) => sum + countedMinutes(record), 0), complete: records.filter(complete).length, pending: records.filter(record => !complete(record)).length }; }
export function monthCalendar(year: number, month: number, records: readonly OvertimeRecord[] = []) {
  if (!Number.isInteger(year) || year < MIN_YEAR || year > MAX_YEAR || !Number.isInteger(month) || month < 1 || month > 12) throw new RangeError("无效年月");
  const prefix = `${year}-${String(month).padStart(2, "0")}`, first = new Date(`${prefix}-01T12:00:00Z`);
  const offset = (first.getUTCDay() + 6) % 7, days = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const grouped = new Map<string, OvertimeRecord[]>();
  for (const record of records) if (record.date.startsWith(`${prefix}-`)) {
    if (!grouped.has(record.date)) grouped.set(record.date, []);
    grouped.get(record.date)!.push(record);
  }
  // Six stable weeks prevent the agenda and the page footer moving between months.
  return Array.from({ length: 42 }, (_, index) => {
    const day = index - offset + 1;
    if (day < 1 || day > days) return null;
    const date = `${prefix}-${String(day).padStart(2, "0")}`, entries = grouped.get(date) ?? [];
    return { date, day, ...summarize(entries), count: entries.length };
  });
}
export function filterRecords(records: readonly OvertimeRecord[], { year, month = 0, search = "" }: OvertimeFilter) {
  const query = search.trim().toLocaleLowerCase();
  return records.filter(record => Number(record.date.slice(0, 4)) === year && (!month || Number(record.date.slice(5, 7)) === month)
    && (!query || `${record.person} ${record.content} ${record.outcome}`.toLocaleLowerCase().includes(query)))
    .sort((a, b) => b.date.localeCompare(a.date) || a.person.localeCompare(b.person, "zh-CN") || a.id.localeCompare(b.id));
}
export function validateRecord(record: OvertimeRecord, allRecords: readonly OvertimeRecord[] = []) {
  if (!validDate(record.date)) return "请选择有效日期（1900—9999 年）";
  if (!record.person.trim() || record.person.trim().length > 80) return "当前账号的人员姓名无效";
  if (record.personId !== undefined && (typeof record.personId !== "string" || !record.personId.trim())) return "人员身份无效";
  if (!record.content.trim()) return "请填写加班内容";
  if (!record.outcome.trim()) return "请填写加班产物";
  if (record.content.length > 10000 || record.outcome.length > 20000) return "内容过长，请适当精简后保存";
  if (!record.periods.length) return "请填写加班时段";
  if (record.periods.some(period => !period.start || !period.end)) return "请补全每段时间的开始和结束时间";
  const result = timeResult(record.periods, record.rest);
  if (result.error) return result.error;
  const durationError = minimumDurationError(result.minutes);
  if (durationError) return durationError;
  const absolute = (entry: OvertimeRecord) => {
    const base = Date.parse(`${entry.date}T00:00:00Z`) / 60000;
    return (timeResult(entry.periods, entry.rest).intervals ?? []).map(range => ({ start: base + range.start, end: base + range.end }));
  };
  const current = absolute(record);
  const samePerson = (other: OvertimeRecord) => record.personId === other.personId;
  for (const other of allRecords) if (other.id !== record.id && samePerson(other)) {
    if (absolute(other).some(a => current.some(b => a.start < b.end && b.start < a.end))) return `该人员与 ${other.date} 的已有记录时段重叠`;
  }
  return null;
}
export function localDate() { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; }
