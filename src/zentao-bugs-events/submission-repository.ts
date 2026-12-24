import { createHash, randomUUID } from "node:crypto";
import { link, mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { LogSubmissionRecord } from "./types.js";
import type { SqlExecutor } from "../storage/database.js";
import { historyItem } from "./iris-history.js";

export class InvalidLogSubmissionRecord extends Error {
  constructor() { super("Stored log submission is invalid"); }
}

export interface LogSubmissionRepository {
  save(record: LogSubmissionRecord): Promise<boolean>;
  replace(record: LogSubmissionRecord): Promise<void>;
  read(submissionId: string): Promise<LogSubmissionRecord | undefined>;
  count(): Promise<number>;
  compareAndSwap(record: LogSubmissionRecord, expectedVersion: number): Promise<boolean>;
  pending(after?: string, limit?: number): Promise<LogSubmissionRecord[]>;
}

export class InMemoryLogSubmissionRepository implements LogSubmissionRepository {
  private readonly records = new Map<string, LogSubmissionRecord>();

  async save(record: LogSubmissionRecord): Promise<boolean> {
    if (this.records.has(record.submissionId)) return false;
    this.records.set(record.submissionId, structuredClone(record));
    return true;
  }

  async replace(record: LogSubmissionRecord): Promise<void> {
    this.records.set(record.submissionId, structuredClone(record));
  }

  async read(submissionId: string) {
    const record = this.records.get(submissionId);
    return record ? structuredClone(record) : undefined;
  }

  async count() { return this.records.size; }

  async history(since: string) {
    return [...this.records.values()].filter(row => row.receivedAt >= since).map(row => historyItem(row));
  }

  async compareAndSwap(record: LogSubmissionRecord, expectedVersion: number): Promise<boolean> {
    const previous = this.records.get(record.submissionId);
    if (!previous || (previous.version ?? 0) !== expectedVersion) return false;
    this.records.set(record.submissionId, structuredClone({ ...record, version: expectedVersion + 1 }));
    return true;
  }

  async pending(after = "", limit = 100): Promise<LogSubmissionRecord[]> {
    return [...this.records.values()].filter(record => record.submissionId > after
      && ["queued", "analyzing", "creating_bug"].includes(record.status))
      .sort((a, b) => a.submissionId < b.submissionId ? -1 : 1)
      .slice(0, limit).map(record => structuredClone(record));
  }
}

export class FileLogSubmissionRepository implements LogSubmissionRepository {
  private readonly mutations = new Map<string, Promise<unknown>>();
  constructor(private readonly directory: string) {}

  private fileName(submissionId: string): string {
    return createHash("sha256").update(submissionId, "utf8").digest("hex");
  }

  private filePath(submissionId: string): string {
    return join(this.directory, `${this.fileName(submissionId)}.json`);
  }

  private backupPath(submissionId: string): string {
    return join(this.directory, `.${this.fileName(submissionId)}.previous`);
  }

  private async writeTemporary(record: LogSubmissionRecord): Promise<string> {
    const temporary = join(this.directory, `.${this.fileName(record.submissionId)}.${randomUUID()}.tmp`);
    await writeFile(temporary, JSON.stringify(record),
      { encoding: "utf8", flag: "wx", mode: 0o600, flush: true });
    return temporary;
  }

  private async replacePublished(temporary: string, submissionId: string): Promise<void> {
    const published = this.filePath(submissionId);
    try {
      await rename(temporary, published);
      return;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (process.platform !== "win32" || (code !== "EEXIST" && code !== "EPERM")) throw error;
    }
    const backup = this.backupPath(submissionId);
    await rm(backup, { force: true });
    let backedUp = false;
    try {
      await link(published, backup);
      backedUp = true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
    await rm(published, { force: true });
    try {
      await link(temporary, published);
    } catch (error) {
      if (backedUp) await link(backup, published).catch(() => undefined);
      throw error;
    } finally {
      await rm(backup, { force: true }).catch(() => undefined);
    }
  }

  private async readPublished(submissionId: string): Promise<string | undefined> {
    const paths = [this.filePath(submissionId), this.backupPath(submissionId)];
    for (let attempt = 0; attempt < 3; attempt++) {
      for (const path of paths) {
        try { return await readFile(path, "utf8"); }
        catch (error) {
          if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
        }
      }
      await new Promise(resolve => setTimeout(resolve, 0));
    }
    return undefined;
  }

  async save(record: LogSubmissionRecord): Promise<boolean> {
    await mkdir(this.directory, { recursive: true });
    const temporary = await this.writeTemporary(record);
    try {
      await link(temporary, this.filePath(record.submissionId));
      return true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "EEXIST") return false;
      throw error;
    } finally {
      await rm(temporary, { force: true }).catch(() => undefined);
    }
  }

  async replace(record: LogSubmissionRecord): Promise<void> {
    await mkdir(this.directory, { recursive: true });
    const temporary = await this.writeTemporary(record);
    try {
      await this.replacePublished(temporary, record.submissionId);
    } finally {
      await rm(temporary, { force: true }).catch(() => undefined);
    }
  }

  async read(submissionId: string): Promise<LogSubmissionRecord | undefined> {
    const content = await this.readPublished(submissionId);
    if (content === undefined) return undefined;
    let parsed: unknown;
    try { parsed = JSON.parse(content); }
    catch { throw new InvalidLogSubmissionRecord(); }
    if (!parsed || typeof parsed !== "object" || (parsed as { submissionId?: unknown }).submissionId !== submissionId) {
      throw new InvalidLogSubmissionRecord();
    }
    return parsed as LogSubmissionRecord;
  }

  async count(): Promise<number> {
    try {
      return (await readdir(this.directory, { withFileTypes: true }))
        .filter(entry => entry.isFile() && entry.name.endsWith(".json")).length;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return 0;
      throw error;
    }
  }

  // Compatibility for development and importing historical files. Production uses PostgreSQL CAS.
  async compareAndSwap(record: LogSubmissionRecord, expectedVersion: number): Promise<boolean> {
    const operation = (this.mutations.get(record.submissionId) ?? Promise.resolve()).catch(() => undefined).then(async () => {
      const previous = await this.read(record.submissionId);
      if (!previous || (previous.version ?? 0) !== expectedVersion) return false;
      await this.replace({ ...record, version: expectedVersion + 1 });
      return true;
    });
    this.mutations.set(record.submissionId, operation);
    try { return await operation; }
    finally { if (this.mutations.get(record.submissionId) === operation) this.mutations.delete(record.submissionId); }
  }

  async records(): Promise<LogSubmissionRecord[]> {
    let names: string[];
    try { names = await readdir(this.directory); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return []; throw error; }
    return Promise.all(names.filter(name => /^[a-f0-9]{64}\.json$/.test(name)).map(async name => {
      const value: unknown = JSON.parse(await readFile(join(this.directory, name), "utf8"));
      if (!value || typeof value !== "object" || typeof (value as LogSubmissionRecord).submissionId !== "string") {
        throw new InvalidLogSubmissionRecord();
      }
      return value as LogSubmissionRecord;
    }));
  }

  async pending(after = "", limit = 100): Promise<LogSubmissionRecord[]> {
    return (await this.records()).filter(record => record.submissionId > after
      && ["queued", "analyzing", "creating_bug"].includes(record.status))
      .sort((a, b) => a.submissionId < b.submissionId ? -1 : 1).slice(0, limit);
  }
}

/** The queued attempt and submission projection live in one row: accepting a job is atomic. */
export class PostgresLogSubmissionRepository implements LogSubmissionRepository {
  constructor(private readonly database: SqlExecutor) {}

  async history(since: string) {
    // Exclude logs, images, prompts and task payloads from the list query.
    const result = await this.database.query<{ record: LogSubmissionRecord & { reanalysisCount: number } }>(`SELECT jsonb_build_object(
      'submissionId', id, 'source', record->'source', 'receivedAt', record->'receivedAt',
      'submitter', record->'submitter', 'echo', record->'echo',
      'reanalysisCount', (SELECT count(*) FROM jsonb_array_elements(NULLIF(record->'attempts', 'null'::jsonb)) AS attempt
        WHERE attempt->>'operation' = 'reanalyze' AND attempt->>'requestHash' IS DISTINCT FROM 'retry'),
      'startedAt', record->'startedAt', 'completedAt', record->'completedAt', 'status', record->'status',
      'decisionStatus', record->'decisionStatus', 'analysisExpiresAt', record->'analysisExpiresAt',
      'failure', jsonb_build_object('stage',record#>'{failure,stage}','code',record#>'{failure,code}'),
      'outcome', jsonb_build_object('action',record#>'{outcome,action}','bugId',record#>'{outcome,bugId}',
        'bugUrl',record#>'{outcome,bugUrl}'),
      'analysis', jsonb_build_object('title',record#>'{analysis,title}','projectTemplateApplied',record#>'{analysis,projectTemplateApplied}')
      ) AS record FROM zentao_log_submissions WHERE record->>'receivedAt' >= $1`, [since]);
    return result.rows.map(row => historyItem(row.record, row.record.reanalysisCount));
  }

  async save(record: LogSubmissionRecord): Promise<boolean> {
    const saved = await this.database.query(`INSERT INTO zentao_log_submissions (id, version, record)
      VALUES ($1, $2, $3::jsonb) ON CONFLICT (id) DO NOTHING`,
    [record.submissionId, record.version ?? 0, JSON.stringify(record)]);
    return saved.rowCount === 1;
  }

  async replace(record: LogSubmissionRecord): Promise<void> {
    // Legacy import callers only; runtime transitions always use compareAndSwap.
    await this.database.query(`INSERT INTO zentao_log_submissions (id, version, record) VALUES ($1, $2, $3::jsonb)
      ON CONFLICT (id) DO UPDATE SET version = EXCLUDED.version, record = EXCLUDED.record`,
    [record.submissionId, record.version ?? 0, JSON.stringify(record)]);
  }

  async read(id: string): Promise<LogSubmissionRecord | undefined> {
    return (await this.database.query<{ record: LogSubmissionRecord }>(
      "SELECT record FROM zentao_log_submissions WHERE id = $1", [id])).rows[0]?.record;
  }

  async count(): Promise<number> {
    return Number((await this.database.query<{ count: string }>("SELECT count(*) AS count FROM zentao_log_submissions")).rows[0]?.count ?? 0);
  }

  async compareAndSwap(record: LogSubmissionRecord, expectedVersion: number): Promise<boolean> {
    const updated = { ...record, version: expectedVersion + 1 };
    const saved = await this.database.query(`UPDATE zentao_log_submissions SET version = $3, record = $4::jsonb,
      updated_at = now() WHERE id = $1 AND version = $2`,
    [record.submissionId, expectedVersion, updated.version, JSON.stringify(updated)]);
    return saved.rowCount === 1;
  }

  async pending(after = "", limit = 100): Promise<LogSubmissionRecord[]> {
    return (await this.database.query<{ record: LogSubmissionRecord }>(`SELECT record FROM zentao_log_submissions
      WHERE id > $1 AND record->>'status' IN ('queued', 'analyzing', 'creating_bug') ORDER BY id LIMIT $2`,
    [after, limit])).rows.map(row => row.record);
  }
}
