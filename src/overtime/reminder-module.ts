import { exactPath } from "../core/http-routes.js";
import type { RelayModule } from "../core/module.js";
import type { DomainEvent } from "../events/types.js";
import { isWorkday, shanghaiDateTime, type WorkCalendar } from "../integrations/work-calendar.js";
import { CalendarProvider } from "../reporting/calendar-provider.js";
import { overtimeReminderEvent } from "./notification-rules.js";

export interface OvertimeReminderConfig { enabled: boolean; publicUrl?: string; calendarFile?: string; calendarCacheDir?: string }
type ReminderCalendar = { forYear(year: number): Promise<WorkCalendar>; close(): Promise<void> };
export const OVERTIME_REMINDER_SCHEDULE = { time: "17:15", timezone: "Asia/Shanghai", catchupMinutes: 30 } as const;

export class OvertimeReminderScheduler {
  private lastDate = "";
  private stopped = false;
  private running?: Promise<void>;
  private timer?: NodeJS.Timeout;
  private state: "idle" | "checking" | "queued" | "skipped" | "failed" | "stopped" = "idle";
  constructor(private readonly config: OvertimeReminderConfig, private readonly calendar: ReminderCalendar,
    private readonly publish: (event: DomainEvent) => Promise<void>, private readonly now: () => Date = () => new Date()) {}
  status() { return { enabled: this.config.enabled, schedule: OVERTIME_REMINDER_SCHEDULE, state: this.state, lastDate: this.lastDate || undefined }; }
  start() { if (!this.config.enabled || this.stopped || this.timer) return; this.timer = setInterval(() => { void this.tick(); }, 15_000); this.timer.unref(); void this.tick(); }
  tick(): Promise<void> {
    if (this.running) return this.running;
    if (this.stopped || !this.config.enabled || !this.config.publicUrl) return Promise.resolve();
    this.running = this.check().catch(() => {
      if (!this.stopped) { this.state = "failed"; console.error(JSON.stringify({ event: "overtime-reminder.failed", error: "Calendar or notification submission unavailable" })); }
    }).finally(() => { this.running = undefined; });
    return this.running;
  }
  private async check() {
    const current = this.now(), day = shanghaiDateTime(current).slice(0, 10), due = Date.parse(`${day}T17:15:00+08:00`);
    if (day === this.lastDate || current.getTime() < due || current.getTime() >= due + 30 * 60_000) return;
    this.state = "checking";
    const calendar = await this.calendar.forYear(Number(day.slice(0, 4)));
    if (this.stopped) return;
    if (!isWorkday(day, calendar)) { this.lastDate = day; this.state = "skipped"; return; }
    // Calendar I/O can cross the delivery window; never enqueue yesterday's or expired reminder.
    if (this.now().getTime() < due || this.now().getTime() >= due + 30 * 60_000) return;
    await this.publish(overtimeReminderEvent(day, this.config.publicUrl!));
    this.lastDate = day; this.state = "queued";
  }
  async close() { this.stopped = true; if (this.timer) clearInterval(this.timer); await this.calendar.close(); await this.running; this.state = "stopped"; }
}
export function createOvertimeReminderModule(config: OvertimeReminderConfig): RelayModule {
  let scheduler: OvertimeReminderScheduler | undefined;
  return { name: "overtime-reminders", initialize() { scheduler?.start(); }, register({ events, http }) {
    scheduler = new OvertimeReminderScheduler(config, new CalendarProvider({ file: config.calendarFile, cacheDir: config.calendarCacheDir }), event => events.publish(event));
    const dispose = http.register({ id: "overtime.reminders.status", method: "GET", access: "authenticated", requiredPermissions: ["notification:manage"],
      match: exactPath("/api/v1/overtime/reminders/status"), handle: () => ({ status: 200, body: scheduler!.status(), headers: { "cache-control": "no-store" } }) });
    return async () => { await scheduler?.close(); dispose(); };
  } };
}
