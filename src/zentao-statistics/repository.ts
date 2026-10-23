import { acquireDatabaseLease, type LeaseDatabase } from "../storage/lease.js";
import type { StatisticsPayload } from "./payload.js";
import type { ConnectorReceipt } from "./connector.js";

export interface StatisticsRun {
  date: string;
  status: "pending" | "failed" | "accepted" | "skipped";
  attempts: number;
  updatedAt: string;
  payload?: StatisticsPayload;
  receipt?: ConnectorReceipt;
  error?: string;
}
export interface StatisticsSession { run?: StatisticsRun; save(run: StatisticsRun): Promise<void> }
export interface StatisticsRepository {
  latest(scope: string): Promise<StatisticsRun | undefined>;
  exclusive<T>(scope: string, date: string, run: (session: StatisticsSession) => Promise<T>): Promise<T | undefined>;
}

export class InMemoryStatisticsRepository implements StatisticsRepository {
  private runs = new Map<string, StatisticsRun>();
  private busy = new Set<string>();
  async latest(scope: string) {
    const values = [...this.runs].filter(([key]) => key.startsWith(`${scope}:`)).map(([, value]) => value);
    return structuredClone(values.sort((a, b) => b.date.localeCompare(a.date))[0]);
  }
  async exclusive<T>(scope: string, date: string, run: (session: StatisticsSession) => Promise<T>): Promise<T | undefined> {
    const key = `${scope}:${date}`;
    if (this.busy.has(key)) return undefined;
    this.busy.add(key);
    try { return await run({ run: structuredClone(this.runs.get(key)), save: async value => { this.runs.set(key, structuredClone(value)); } }); }
    finally { this.busy.delete(key); }
  }
}

export class PostgresStatisticsRepository implements StatisticsRepository {
  constructor(private readonly database: LeaseDatabase) {}
  async latest(scope: string) {
    const result = await this.database.query<{ state: StatisticsRun }>(
      "SELECT state FROM zentao_statistics_runs WHERE scope = $1 ORDER BY report_date DESC LIMIT 1", [scope]);
    return result.rows[0]?.state;
  }
  async exclusive<T>(scope: string, date: string, run: (session: StatisticsSession) => Promise<T>): Promise<T | undefined> {
    const lease = await acquireDatabaseLease(this.database, `zentao-statistics:${scope}:${date}`, 10 * 60_000);
    if (!lease) return undefined;
    try {
      const result = await this.database.query<{ state: StatisticsRun }>(
        "SELECT state FROM zentao_statistics_runs WHERE scope = $1 AND report_date = $2", [scope, date]);
      return await run({ run: result.rows[0]?.state, save: async value => {
        if (!await lease.renew()) throw new Error("ZenTao statistics lease expired");
        await this.database.query(`INSERT INTO zentao_statistics_runs (scope, report_date, state) VALUES ($1, $2, $3::jsonb)
          ON CONFLICT (scope, report_date) DO UPDATE SET state = EXCLUDED.state`, [scope, date, JSON.stringify(value)]);
      } });
    } finally { await lease.release(); }
  }
}
