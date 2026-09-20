import { McpQueryError } from "./mcp.js";

export class WebTaskPoller {
  private timer?: NodeJS.Timeout;
  private active?: Promise<void>;
  private readonly abort = new AbortController();
  private started = false;
  private nextPollAt?: string;
  private lastError?: string;

  constructor(private readonly run: (signal: AbortSignal) => Promise<unknown>, private readonly intervalMs: number) {}

  start(): void {
    if (this.started || this.abort.signal.aborted) return;
    this.started = true;
    this.tick();
    this.timer = setInterval(() => this.tick(), this.intervalMs);
    this.timer.unref();
  }

  private tick(): void {
    this.nextPollAt = new Date(Date.now() + this.intervalMs).toISOString();
    if (this.active) return;
    this.active = Promise.resolve().then(() => this.run(this.abort.signal)).then(() => { this.lastError = undefined; })
      .catch(error => {
        if (this.abort.signal.aborted) return;
        this.lastError = error instanceof McpQueryError ? error.message : "Web task sync failed; retrying at the next interval";
        console.error(JSON.stringify({ event: "web-task-sync.error", error: this.lastError }));
      }).finally(() => { this.active = undefined; });
  }

  status() { return { running: this.started && !this.abort.signal.aborted, polling: Boolean(this.active),
    nextPollAt: this.nextPollAt, lastError: this.lastError }; }

  async close(): Promise<void> {
    this.abort.abort();
    if (this.timer) clearInterval(this.timer);
    this.nextPollAt = undefined;
    await this.active;
  }
}
