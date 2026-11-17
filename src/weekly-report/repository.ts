import type { QueryResultRow } from "pg";
import type { SqlExecutor } from "../storage/database.js";
import type { WeeklyReportConnection, WeeklyReportMcpStage, WeeklyReportMcpStageStatus, WeeklyReportRun } from "./types.js";

export interface WeeklyReportRepository {
  saveConnection(connection: WeeklyReportConnection): Promise<void>;
  getConnection(id: string): Promise<WeeklyReportConnection | undefined>;
  getConnectionByName(name: string): Promise<WeeklyReportConnection | undefined>;
  listConnections(): Promise<WeeklyReportConnection[]>;
  touchConnection(id: string, at: string): Promise<void>;
  beginMcpFailure(id: string, key: string, stage: WeeklyReportMcpStage, at: string): Promise<{ shouldNotify: boolean; startedAt: string }>;
  markMcpFailureNotified(id: string, key: string, stage: WeeklyReportMcpStage, at: string): Promise<void>;
  getMcpStage(id: string, periodEnd: string, stage: WeeklyReportMcpStage): Promise<{ status: WeeklyReportMcpStageStatus; checkedAt: string } | undefined>;
  saveMcpStage(id: string, periodEnd: string, stage: WeeklyReportMcpStage, status: WeeklyReportMcpStageStatus, at: string): Promise<void>;
  clearMcpFailure(id: string): Promise<void>;
  saveRun(run: WeeklyReportRun): Promise<void>;
  getRun(id: string): Promise<WeeklyReportRun | undefined>;
  getLatestRun(connectionId: string, periodStart: string, periodEnd: string): Promise<WeeklyReportRun | undefined>;
}

export class InMemoryWeeklyReportRepository implements WeeklyReportRepository {
  private readonly connections = new Map<string, WeeklyReportConnection>();
  private readonly runs = new Map<string, WeeklyReportRun>();
  async saveConnection(connection: WeeklyReportConnection): Promise<void> {
    for (const [id, value] of this.connections) if (id !== connection.id && value.name === connection.name) this.connections.delete(id);
    this.connections.set(connection.id, structuredClone(connection));
  }
  async getConnection(id: string): Promise<WeeklyReportConnection | undefined> { return structuredClone(this.connections.get(id)); }
  async getConnectionByName(name: string): Promise<WeeklyReportConnection | undefined> {
    const value = [...this.connections.values()].find(connection => connection.name === name);
    return value ? structuredClone(value) : undefined;
  }
  async listConnections(): Promise<WeeklyReportConnection[]> {
    return [...this.connections.values()].map(value => structuredClone(value));
  }
  async touchConnection(id: string, at: string): Promise<void> {
    const value = this.connections.get(id);
    if (value) value.updatedAt = at;
  }
  async beginMcpFailure(id: string, key: string, stage: WeeklyReportMcpStage, at: string): Promise<{ shouldNotify: boolean; startedAt: string }> {
    const value = this.connections.get(id);
    if (!value) return { shouldNotify: false, startedAt: at };
    const previousKey = value.mcpFailureKey;
    const notified = stage === "check_14" ? value.mcpFailureNotifiedAt : value.mcpFailureFinalNotifiedAt;
    if (previousKey === key && value.mcpFailureStartedAt && notified) {
      return { shouldNotify: false, startedAt: value.mcpFailureStartedAt };
    }
    const startedAt = previousKey === key && value.mcpFailureStartedAt ? value.mcpFailureStartedAt : at;
    value.mcpFailureKey = key;
    value.mcpFailureStartedAt = startedAt;
    if (previousKey !== key) {
      delete value.mcpFailureNotifiedAt;
      delete value.mcpFailureFinalNotifiedAt;
    }
    return { shouldNotify: true, startedAt };
  }
  async markMcpFailureNotified(id: string, key: string, stage: WeeklyReportMcpStage, at: string): Promise<void> {
    const value = this.connections.get(id);
    if (value?.mcpFailureKey === key) {
      if (stage === "check_14") value.mcpFailureNotifiedAt = at;
      else value.mcpFailureFinalNotifiedAt = at;
    }
  }
  async getMcpStage(id: string, periodEnd: string, stage: WeeklyReportMcpStage): Promise<{ status: WeeklyReportMcpStageStatus; checkedAt: string } | undefined> {
    const value = this.connections.get(id);
    return value?.mcpCheckPeriodEnd === periodEnd && value.mcpCheckStage === stage && value.mcpCheckStatus && value.mcpCheckedAt
      ? { status: value.mcpCheckStatus, checkedAt: value.mcpCheckedAt } : undefined;
  }
  async saveMcpStage(id: string, periodEnd: string, stage: WeeklyReportMcpStage, status: WeeklyReportMcpStageStatus, at: string): Promise<void> {
    const value = this.connections.get(id);
    if (value) { value.mcpCheckPeriodEnd = periodEnd; value.mcpCheckStage = stage; value.mcpCheckStatus = status; value.mcpCheckedAt = at; }
  }
  async clearMcpFailure(id: string): Promise<void> {
    const value = this.connections.get(id);
  if (value) { delete value.mcpFailureKey; delete value.mcpFailureStartedAt; delete value.mcpFailureNotifiedAt; delete value.mcpFailureFinalNotifiedAt; }
  }
  async saveRun(run: WeeklyReportRun): Promise<void> { this.runs.set(run.id, structuredClone(run)); }
  async getRun(id: string): Promise<WeeklyReportRun | undefined> { return structuredClone(this.runs.get(id)); }
  async getLatestRun(connectionId: string, periodStart: string, periodEnd: string): Promise<WeeklyReportRun | undefined> {
    const matches = [...this.runs.values()].filter(value => value.connectionId === connectionId
      && value.periodStart === periodStart && value.periodEnd === periodEnd)
      .sort((left, right) => right.createdAt.localeCompare(left.createdAt));
    return matches[0] ? structuredClone(matches[0]) : undefined;
  }
}

interface Database extends SqlExecutor { withConnection<T>(run: (client: SqlExecutor) => Promise<T>): Promise<T> }

interface ConnectionRow extends QueryResultRow {
  id: string; name: string; group_name: string; position: string; encrypted_url: string; created_at: Date; updated_at: Date;
  mcp_failure_key: string | null; mcp_failure_started_at: Date | null; mcp_failure_notified_at: Date | null; mcp_failure_final_notified_at: Date | null;
  mcp_check_period_end: string | null; mcp_check_stage: WeeklyReportMcpStage | null; mcp_check_status: WeeklyReportMcpStageStatus | null; mcp_checked_at: Date | null;
}
interface RunRow extends QueryResultRow {
  id: string; connection_id: string; period_start: string; period_end: string; status: WeeklyReportRun["status"];
  preview: WeeklyReportRun["preview"]; created_at: Date; applied_at: Date | null;
}

function connection(row: ConnectionRow): WeeklyReportConnection {
  return { id: row.id, name: row.name, group: row.group_name as WeeklyReportConnection["group"],
    position: row.position as WeeklyReportConnection["position"], encryptedUrl: row.encrypted_url,
    createdAt: row.created_at.toISOString(), updatedAt: row.updated_at.toISOString(),
    ...(row.mcp_failure_key ? { mcpFailureKey: row.mcp_failure_key } : {}),
    ...(row.mcp_failure_started_at ? { mcpFailureStartedAt: row.mcp_failure_started_at.toISOString() } : {}),
    ...(row.mcp_failure_notified_at ? { mcpFailureNotifiedAt: row.mcp_failure_notified_at.toISOString() } : {}),
    ...(row.mcp_failure_final_notified_at ? { mcpFailureFinalNotifiedAt: row.mcp_failure_final_notified_at.toISOString() } : {}),
    ...(row.mcp_check_period_end ? { mcpCheckPeriodEnd: row.mcp_check_period_end } : {}),
    ...(row.mcp_check_stage ? { mcpCheckStage: row.mcp_check_stage } : {}),
    ...(row.mcp_check_status ? { mcpCheckStatus: row.mcp_check_status } : {}),
    ...(row.mcp_checked_at ? { mcpCheckedAt: row.mcp_checked_at.toISOString() } : {}) };
}
function run(row: RunRow): WeeklyReportRun {
  return { id: row.id, connectionId: row.connection_id, periodStart: row.period_start, periodEnd: row.period_end,
    status: row.status, preview: row.preview, createdAt: row.created_at.toISOString(),
    ...(row.applied_at ? { appliedAt: row.applied_at.toISOString() } : {}) };
}

export class PostgresWeeklyReportRepository implements WeeklyReportRepository {
  constructor(private readonly database: SqlExecutor) {}
  async saveConnection(value: WeeklyReportConnection): Promise<void> {
    const save = async (client: SqlExecutor, transaction: boolean): Promise<void> => {
      try {
        if (transaction) {
          await client.query("BEGIN");
          await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`weekly-report:name:${value.name}`]);
        }
        await client.query("DELETE FROM weekly_report_connections WHERE name = $1 AND id <> $2", [value.name, value.id]);
        await client.query(`INSERT INTO weekly_report_connections
          (id, name, group_name, position, encrypted_url, created_at, updated_at,
           mcp_failure_key, mcp_failure_started_at, mcp_failure_notified_at, mcp_failure_final_notified_at,
           mcp_check_period_end, mcp_check_stage, mcp_check_status, mcp_checked_at)
          VALUES ($1, $2, $3, $4, $5, $6, $6, $7, $8, $9, $10, $11, $12, $13, $14)
          ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, group_name = EXCLUDED.group_name,
            position = EXCLUDED.position, encrypted_url = EXCLUDED.encrypted_url, updated_at = EXCLUDED.updated_at,
            mcp_failure_key = EXCLUDED.mcp_failure_key, mcp_failure_started_at = EXCLUDED.mcp_failure_started_at,
            mcp_failure_notified_at = EXCLUDED.mcp_failure_notified_at, mcp_failure_final_notified_at = EXCLUDED.mcp_failure_final_notified_at,
            mcp_check_period_end = EXCLUDED.mcp_check_period_end, mcp_check_stage = EXCLUDED.mcp_check_stage,
            mcp_check_status = EXCLUDED.mcp_check_status, mcp_checked_at = EXCLUDED.mcp_checked_at`,
          [value.id, value.name, value.group, value.position, value.encryptedUrl, value.updatedAt,
            value.mcpFailureKey ?? null, value.mcpFailureStartedAt ?? null, value.mcpFailureNotifiedAt ?? null,
            value.mcpFailureFinalNotifiedAt ?? null, value.mcpCheckPeriodEnd ?? null, value.mcpCheckStage ?? null,
            value.mcpCheckStatus ?? null, value.mcpCheckedAt ?? null]);
        if (transaction) await client.query("COMMIT");
      } catch (error) {
        if (transaction) await client.query("ROLLBACK").catch(() => undefined);
        throw error;
      }
    };
    const database = this.database as Partial<Database>;
    if (typeof database.withConnection === "function") await database.withConnection(client => save(client, true));
    else await save(this.database, false);
  }
  async getConnection(id: string): Promise<WeeklyReportConnection | undefined> {
    const result = await this.database.query<ConnectionRow>("SELECT * FROM weekly_report_connections WHERE id = $1", [id]);
    return result.rows[0] ? connection(result.rows[0]) : undefined;
  }
  async getConnectionByName(name: string): Promise<WeeklyReportConnection | undefined> {
    const result = await this.database.query<ConnectionRow>("SELECT * FROM weekly_report_connections WHERE name = $1 ORDER BY updated_at DESC LIMIT 1", [name]);
    return result.rows[0] ? connection(result.rows[0]) : undefined;
  }
  async listConnections(): Promise<WeeklyReportConnection[]> {
    const result = await this.database.query<ConnectionRow>("SELECT * FROM weekly_report_connections ORDER BY updated_at DESC");
    return result.rows.map(connection);
  }
  async touchConnection(id: string, at: string): Promise<void> {
    await this.database.query("UPDATE weekly_report_connections SET updated_at = $2 WHERE id = $1", [id, at]);
  }
  async beginMcpFailure(id: string, key: string, stage: WeeklyReportMcpStage, at: string): Promise<{ shouldNotify: boolean; startedAt: string }> {
    const result = await this.database.query<ConnectionRow>("SELECT * FROM weekly_report_connections WHERE id = $1", [id]);
    const value = result.rows[0];
    if (!value) return { shouldNotify: false, startedAt: at };
    const notified = stage === "check_14" ? value.mcp_failure_notified_at : value.mcp_failure_final_notified_at;
    if (value.mcp_failure_key === key && value.mcp_failure_started_at && notified) {
      return { shouldNotify: false, startedAt: value.mcp_failure_started_at.toISOString() };
    }
    const startedAt = value.mcp_failure_key === key && value.mcp_failure_started_at
      ? value.mcp_failure_started_at.toISOString() : at;
    await this.database.query(`UPDATE weekly_report_connections SET mcp_failure_key = $2,
      mcp_failure_started_at = $3,
      mcp_failure_notified_at = CASE WHEN mcp_failure_key = $2 THEN mcp_failure_notified_at ELSE NULL END,
      mcp_failure_final_notified_at = CASE WHEN mcp_failure_key = $2 THEN mcp_failure_final_notified_at ELSE NULL END
      WHERE id = $1`, [id, key, startedAt]);
    return { shouldNotify: true, startedAt };
  }
  async markMcpFailureNotified(id: string, key: string, stage: WeeklyReportMcpStage, at: string): Promise<void> {
    await this.database.query(`UPDATE weekly_report_connections SET ${stage === "check_14" ? "mcp_failure_notified_at" : "mcp_failure_final_notified_at"} = $3
      WHERE id = $1 AND mcp_failure_key = $2`, [id, key, at]);
  }
  async getMcpStage(id: string, periodEnd: string, stage: WeeklyReportMcpStage): Promise<{ status: WeeklyReportMcpStageStatus; checkedAt: string } | undefined> {
    const result = await this.database.query<ConnectionRow>("SELECT * FROM weekly_report_connections WHERE id = $1", [id]);
    const value = result.rows[0];
    return value?.mcp_check_period_end === periodEnd && value.mcp_check_stage === stage && value.mcp_check_status && value.mcp_checked_at
      ? { status: value.mcp_check_status, checkedAt: value.mcp_checked_at.toISOString() } : undefined;
  }
  async saveMcpStage(id: string, periodEnd: string, stage: WeeklyReportMcpStage, status: WeeklyReportMcpStageStatus, at: string): Promise<void> {
    await this.database.query(`UPDATE weekly_report_connections SET mcp_check_period_end = $2, mcp_check_stage = $3,
      mcp_check_status = $4, mcp_checked_at = $5 WHERE id = $1`, [id, periodEnd, stage, status, at]);
  }
  async clearMcpFailure(id: string): Promise<void> {
    await this.database.query(`UPDATE weekly_report_connections SET mcp_failure_key = NULL,
      mcp_failure_started_at = NULL, mcp_failure_notified_at = NULL, mcp_failure_final_notified_at = NULL WHERE id = $1`, [id]);
  }
  async saveRun(value: WeeklyReportRun): Promise<void> {
    await this.database.query(`INSERT INTO weekly_report_runs
      (id, connection_id, period_start, period_end, status, preview, created_at, applied_at)
      VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8)
      ON CONFLICT (id) DO UPDATE SET status = EXCLUDED.status, preview = EXCLUDED.preview, applied_at = EXCLUDED.applied_at`,
      [value.id, value.connectionId, value.periodStart, value.periodEnd, value.status, JSON.stringify(value.preview), value.createdAt, value.appliedAt ?? null]);
  }
  async getRun(id: string): Promise<WeeklyReportRun | undefined> {
    const result = await this.database.query<RunRow>("SELECT * FROM weekly_report_runs WHERE id = $1", [id]);
    return result.rows[0] ? run(result.rows[0]) : undefined;
  }
  async getLatestRun(connectionId: string, periodStart: string, periodEnd: string): Promise<WeeklyReportRun | undefined> {
    const result = await this.database.query<RunRow>(`SELECT * FROM weekly_report_runs
      WHERE connection_id = $1 AND period_start = $2 AND period_end = $3
      ORDER BY created_at DESC LIMIT 1`, [connectionId, periodStart, periodEnd]);
    return result.rows[0] ? run(result.rows[0]) : undefined;
  }
}
