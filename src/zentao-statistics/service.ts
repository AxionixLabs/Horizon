import { createHash } from "node:crypto";
import type { ZentaoStatisticsConfig } from "./config.js";
import { collectStatistics, statisticsDate } from "./payload.js";
import { submitStatistics } from "./connector.js";
import type { StatisticsRepository, StatisticsRun } from "./repository.js";

export class ZentaoStatisticsService {
  readonly scope: string;
  constructor(private readonly config: ZentaoStatisticsConfig, private readonly repository: StatisticsRepository,
    private readonly request: typeof fetch = fetch, private readonly now: () => Date = () => new Date()) {
    this.scope = createHash("sha256").update(JSON.stringify({ baseUrl: config.connection.baseUrl,
      groups: config.groups, destination: config.webhookUrl })).digest("hex").slice(0, 24);
  }
  preview() { return collectStatistics(this.config, this.request, this.now); }
  async latest() {
    const run = await this.repository.latest(this.scope);
    if (!run) return undefined;
    return { date: run.date, status: run.status, attempts: run.attempts, updatedAt: run.updatedAt,
      productCount: run.payload?.productCount, totals: run.payload?.totals, receipt: run.receipt, error: run.error };
  }
  async process(scheduledAt: number): Promise<string> {
    if (!this.config.enabled || !this.config.webhookUrl) return "disabled";
    if (!Number.isFinite(scheduledAt)) return "skipped-invalid-schedule";
    const date = statisticsDate(new Date(scheduledAt));
    const due = Date.parse(`${date}T17:00:00+08:00`);
    const inWindow = () => this.now().getTime() >= due && this.now().getTime() < due + 2 * 3_600_000;
    if (!inWindow()) return "skipped-outside-window";
    return await this.repository.exclusive(this.scope, date, async session => {
      if (session.run?.status === "accepted") return "already-accepted";
      const run: StatisticsRun = { ...session.run, date, status: "pending", attempts: (session.run?.attempts ?? 0) + 1,
        updatedAt: this.now().toISOString() };
      delete run.error;
      await session.save(run);
      try {
        run.payload ??= await this.preview();
        if (run.payload.date !== date) throw new Error("Statistics date mismatch");
      } catch {
        run.status = "failed";
        run.error = "ZenTao statistics collection failed; no payload submitted";
        await session.save(run);
        throw new Error(run.error);
      }
      // Freeze before HTTP submission; retries after a restart reuse these exact counts and record keys.
      await session.save(run);
      if (!inWindow()) {
        run.status = "skipped";
        run.updatedAt = this.now().toISOString();
        await session.save(run);
        return "skipped-outside-window";
      }
      try { run.receipt = await submitStatistics(this.config.webhookUrl!, run.payload, this.request); }
      catch {
        run.status = "failed";
        run.error = "Connector acceptance was not confirmed; check the connector flow execution records";
        run.updatedAt = this.now().toISOString();
        await session.save(run);
        throw new Error(run.error);
      }
      run.status = "accepted";
      run.updatedAt = this.now().toISOString();
      await session.save(run);
      return "accepted";
    }) ?? "busy";
  }
}
