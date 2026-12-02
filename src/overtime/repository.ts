import type { PostgresDatabase } from "../storage/database.js";
import type { OvertimeRecord, YearSummary } from "./types.js";

export interface RecordChange { record: OvertimeRecord; remove?: boolean }
export interface OvertimeRepository {
  list(year: number, ownerId?: string): Promise<OvertimeRecord[]>;
  years(ownerId?: string): Promise<YearSummary[]>;
  ownerOf(id: string): Promise<string | undefined>;
  /** Serializes validation and mutation per owner, including adjacent dates/years. */
  change(ownerId: string, apply: (records: readonly OvertimeRecord[]) => RecordChange): Promise<OvertimeRecord>;
}

export class InMemoryOvertimeRepository implements OvertimeRepository {
  private readonly records = new Map<string, OvertimeRecord>();
  async ownerOf(id: string): Promise<string | undefined> { return this.records.get(id)?.personId; }
  async list(year: number, ownerId?: string): Promise<OvertimeRecord[]> {
    return structuredClone([...this.records.values()].filter(record => record.date.startsWith(`${year}-`) && (!ownerId || record.personId === ownerId)));
  }
  async years(ownerId?: string): Promise<YearSummary[]> {
    const counts = new Map<number, number>();
    for (const record of this.records.values()) if (!ownerId || record.personId === ownerId) {
      const year = Number(record.date.slice(0, 4)); counts.set(year, (counts.get(year) ?? 0) + 1);
    }
    return [...counts].map(([year, count]) => ({ year, count })).sort((a, b) => b.year - a.year);
  }
  async change(ownerId: string, apply: (records: readonly OvertimeRecord[]) => RecordChange): Promise<OvertimeRecord> {
    // Synchronous callback + commit is atomic in the in-memory implementation.
    const change = apply(structuredClone([...this.records.values()].filter(record => record.personId === ownerId)));
    const existing = this.records.get(change.record.id);
    if (existing && existing.personId !== ownerId) throw new Error("Record identifier conflict");
    if (change.remove) this.records.delete(change.record.id);
    else this.records.set(change.record.id, structuredClone(change.record));
    return structuredClone(change.record);
  }
}

export class PostgresOvertimeRepository implements OvertimeRepository {
  constructor(private readonly database: PostgresDatabase) {}
  async ownerOf(id: string): Promise<string | undefined> {
    const result = await this.database.query<{ owner_id: string }>("SELECT owner_id FROM overtime_records WHERE id = $1", [id]);
    return result.rows[0]?.owner_id;
  }
  async list(year: number, ownerId?: string): Promise<OvertimeRecord[]> {
    const result = await this.database.query<{ data: OvertimeRecord }>(
      "SELECT data FROM overtime_records WHERE record_date >= $1 AND record_date <= $2 AND ($3::text IS NULL OR owner_id = $3) ORDER BY record_date DESC, id",
      [`${year}-01-01`, `${year}-12-31`, ownerId ?? null]);
    return result.rows.map(row => row.data);
  }
  async years(ownerId?: string): Promise<YearSummary[]> {
    const result = await this.database.query<YearSummary>(
      "SELECT EXTRACT(YEAR FROM record_date)::integer AS year, COUNT(*)::integer AS count FROM overtime_records WHERE ($1::text IS NULL OR owner_id = $1) GROUP BY 1 ORDER BY 1 DESC", [ownerId ?? null]);
    return result.rows;
  }
  async change(ownerId: string, apply: (records: readonly OvertimeRecord[]) => RecordChange): Promise<OvertimeRecord> {
    return this.database.withConnection(async client => {
      await client.query("BEGIN");
      try {
        // Lock the identity even when no record exists yet: two concurrent inserts
        // cannot both validate against an empty list and create overlapping time.
        await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 78341))", [ownerId]);
        const existing = await client.query<{ data: OvertimeRecord }>("SELECT data FROM overtime_records WHERE owner_id = $1", [ownerId]);
        const { record, remove } = apply(existing.rows.map(row => row.data));
        if (remove) await client.query("DELETE FROM overtime_records WHERE id = $1 AND owner_id = $2", [record.id, ownerId]);
        else if (existing.rows.some(row => row.data.id === record.id)) {
          await client.query("UPDATE overtime_records SET record_date = $3, data = $4::jsonb WHERE id = $1 AND owner_id = $2", [record.id, ownerId, record.date, JSON.stringify(record)]);
        } else await client.query("INSERT INTO overtime_records (id, owner_id, record_date, data) VALUES ($1, $2, $3, $4::jsonb)", [record.id, ownerId, record.date, JSON.stringify(record)]);
        await client.query("COMMIT"); return record;
      } catch (error) { await client.query("ROLLBACK"); throw error; }
    });
  }
}
