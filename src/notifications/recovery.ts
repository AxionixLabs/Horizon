import type { NotificationService } from "./queue.js";

export class NotificationRecovery {
  private timer?: NodeJS.Timeout;
  private active?: Promise<void>;
  private stopped = false;
  private lastCheckedAt?: string;
  private lastError?: string;
  private checked = 0;

  constructor(private readonly service: NotificationService, private readonly intervalMs = 30_000) {}

  start(): void {
    if (this.timer || this.stopped) return;
    this.tick();
    this.timer = setInterval(() => this.tick(), this.intervalMs);
    this.timer.unref();
  }

  private tick(): void {
    if (this.active || this.stopped) return;
    this.active = this.service.recover(new Date(Date.now() - Math.max(this.intervalMs, 30_000)).toISOString())
      .then(result => {
        this.lastCheckedAt = new Date().toISOString(); this.checked = result.checked;
        this.lastError = result.errors ? "Some notification tasks could not be recovered" : undefined;
      }).catch(() => { this.lastError = "Notification recovery temporarily unavailable"; })
      .finally(() => { this.active = undefined; });
  }

  status() { return { running: Boolean(this.timer) && !this.stopped, checking: Boolean(this.active),
    lastCheckedAt: this.lastCheckedAt, checked: this.checked, lastError: this.lastError }; }

  async close(): Promise<void> {
    this.stopped = true;
    if (this.timer) clearInterval(this.timer);
    await this.active;
  }
}
