/** 养护日历日不受设备时区影响。 */
const DAY = 86_400_000;
export type CareDue = { dueDate: string; status: "upcoming" | "today" | "overdue"; daysRemaining: number };

function dayNumber(value: string): number {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value.slice(0, 4) < "0001") throw new RangeError("无效养护日期");
  const time = Date.parse(value + "T00:00:00.000Z");
  if (!Number.isFinite(time) || new Date(time).toISOString().slice(0, 10) !== value) throw new RangeError("无效养护日期");
  return time / DAY;
}

/** 仅基于人工确认周期与有效记录；没有基准就没有到期日。 */
export function calculateCareDue(today: string, anchorDate: string | null, intervalDays: number | null): CareDue | null {
  const current = dayNumber(today);
  if (intervalDays !== null && (!Number.isInteger(intervalDays) || intervalDays < 1 || intervalDays > 3660)) throw new RangeError("无效养护周期");
  const anchor = anchorDate === null ? null : dayNumber(anchorDate);
  if (anchor !== null && anchor > current) throw new RangeError("养护基准不能晚于当前日期");
  if (anchor === null || intervalDays === null) return null;
  const due = anchor + intervalDays;
  const dueDate = new Date(due * DAY).toISOString().slice(0, 10);
  dayNumber(dueDate);
  const daysRemaining = due - current;
  return { dueDate, daysRemaining, status: daysRemaining < 0 ? "overdue" : daysRemaining === 0 ? "today" : "upcoming" };
}
