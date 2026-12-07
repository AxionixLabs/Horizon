import type { PostgresDatabase, SqlExecutor } from "../storage/database.js";
import type { AssetRecord, PhoneLoanAction, PhoneLoanEvent, StoredAssetRecord } from "./types.js";

type ReminderEvents = (records: readonly StoredAssetRecord[]) => PhoneLoanEvent[];

export interface PhoneLoanRepository {
  list(): Promise<StoredAssetRecord[]>;
  read(id: string): Promise<StoredAssetRecord | undefined>;
  nextSystemAssetId(): Promise<string>;
  wasReturn(id: string, version: number): Promise<boolean>;
  create(record: AssetRecord, action: PhoneLoanAction): Promise<void>;
  removeMany(records: readonly AssetRecord[]): Promise<string[]>;
  compareAndSwap(record: AssetRecord, expectedVersion: number, action: PhoneLoanAction, event?: PhoneLoanEvent): Promise<boolean>;
  freezeReminders(date: string, buildEvents: ReminderEvents): Promise<number>;
  pending(): Promise<PhoneLoanEvent[]>;
  markDispatched(id: string): Promise<void>;
}

export class InMemoryPhoneLoanRepository implements PhoneLoanRepository {
  private readonly records = new Map<string, StoredAssetRecord>();
  private readonly actions = new Map<string, PhoneLoanAction>();
  private readonly outbox = new Map<string, { event: PhoneLoanEvent; dispatched: boolean }>();
  private readonly reminders = new Map<string, number>();
  private sequence = 0;

  async list(): Promise<StoredAssetRecord[]> {
    return [...this.records.values()].map(record => structuredClone(record));
  }

  async read(id: string): Promise<StoredAssetRecord | undefined> {
    return structuredClone(this.records.get(id));
  }

  async nextSystemAssetId(): Promise<string> {
    this.sequence += 1;
    return `AST-${String(this.sequence).padStart(6, "0")}`;
  }

  async wasReturn(id: string, version: number): Promise<boolean> {
    return this.actions.get(`${id}/${version}`)?.kind === "return";
  }

  async create(record: AssetRecord, action: PhoneLoanAction): Promise<void> {
    if (this.records.has(record.id)) throw new Error("Phone asset already exists");
    this.records.set(record.id, structuredClone(record));
    this.actions.set(`${record.id}/${record.version}`, structuredClone(action));
  }

  async removeMany(records: readonly AssetRecord[]): Promise<string[]> {
    const removed: string[] = [];
    for (const record of records) {
      if (!this.records.has(record.id)) continue;
      this.records.delete(record.id);
      for (const key of this.actions.keys()) if (key.startsWith(`${record.id}/`)) this.actions.delete(key);
      removed.push(record.id);
    }
    return removed;
  }

  async compareAndSwap(record: AssetRecord, expectedVersion: number, action: PhoneLoanAction,
    event?: PhoneLoanEvent): Promise<boolean> {
    if (this.records.get(record.id)?.version !== expectedVersion) return false;
    this.records.set(record.id, structuredClone(record));
    this.actions.set(`${record.id}/${record.version}`, structuredClone(action));
    if (event) this.outbox.set(event.id, { event: structuredClone(event), dispatched: false });
    return true;
  }

  async freezeReminders(date: string, buildEvents: ReminderEvents): Promise<number> {
    const existing = this.reminders.get(date);
    if (existing !== undefined) return existing;
    const events = buildEvents([...this.records.values()].map(record => structuredClone(record)));
    for (const event of events) this.outbox.set(event.id, { event: structuredClone(event), dispatched: false });
    this.reminders.set(date, events.length);
    return events.length;
  }

  async pending(): Promise<PhoneLoanEvent[]> {
    return [...this.outbox.values()].filter(entry => !entry.dispatched).map(entry => structuredClone(entry.event));
  }

  async markDispatched(id: string): Promise<void> {
    const entry = this.outbox.get(id);
    if (entry) entry.dispatched = true;
  }
}

export class PostgresPhoneLoanRepository implements PhoneLoanRepository {
  constructor(private readonly database: Pick<PostgresDatabase, "query" | "withConnection">) {}

  async list(): Promise<StoredAssetRecord[]> {
    const result = await this.database.query<{ record: StoredAssetRecord }>(
      "SELECT record FROM phone_loan_assets ORDER BY id");
    return result.rows.map(row => row.record);
  }

  async read(id: string): Promise<StoredAssetRecord | undefined> {
    const result = await this.database.query<{ record: StoredAssetRecord }>(
      "SELECT record FROM phone_loan_assets WHERE id = $1", [id]);
    return result.rows[0]?.record;
  }

  async nextSystemAssetId(): Promise<string> {
    const result = await this.database.query<{ system_asset_id: string }>(
      "SELECT 'AST-' || lpad(nextval('phone_loan_asset_id_seq')::text, 6, '0') AS system_asset_id");
    return result.rows[0]!.system_asset_id;
  }

  async wasReturn(id: string, version: number): Promise<boolean> {
    const result = await this.database.query(
      "SELECT 1 FROM phone_loan_actions WHERE asset_id = $1 AND version = $2 AND kind = 'return'", [id, version]);
    return result.rows.length > 0;
  }

  async create(record: AssetRecord, action: PhoneLoanAction): Promise<void> {
    await this.transaction(async client => {
      await client.query("INSERT INTO phone_loan_assets (id, version, record) VALUES ($1, $2, $3)",
        [record.id, record.version, record]);
      await this.insertAction(client, record, action);
    });
  }

  async removeMany(records: readonly AssetRecord[]): Promise<string[]> {
    return this.transaction(async client => {
      const ids = records.map(record => record.id);
      if (ids.length === 0) return [];
      await client.query("DELETE FROM phone_loan_actions WHERE asset_id = ANY($1::text[])", [ids]);
      const result = await client.query<{ id: string }>(
        "DELETE FROM phone_loan_assets WHERE id = ANY($1::text[]) RETURNING id", [ids]);
      return result.rows.map(row => row.id);
    });
  }

  async compareAndSwap(record: AssetRecord, expectedVersion: number, action: PhoneLoanAction,
    event?: PhoneLoanEvent): Promise<boolean> {
    return this.transaction(async client => {
      const result = await client.query(
        "UPDATE phone_loan_assets SET version = $3, record = $4 WHERE id = $1 AND version = $2",
        [record.id, expectedVersion, record.version, record]);
      if (result.rowCount !== 1) return false;
      await this.insertAction(client, record, action);
      if (event) await this.insertEvents(client, [event]);
      return true;
    });
  }

  async freezeReminders(date: string, buildEvents: ReminderEvents): Promise<number> {
    return this.transaction(async client => {
      const inserted = await client.query(
        "INSERT INTO phone_loan_reminder_runs (run_date) VALUES ($1) ON CONFLICT DO NOTHING", [date]);
      if (inserted.rowCount === 0) {
        const existing = await client.query<{ event_count: number }>(
          "SELECT event_count FROM phone_loan_reminder_runs WHERE run_date = $1", [date]);
        return existing.rows[0]!.event_count;
      }
      const result = await client.query<{ record: StoredAssetRecord }>(`SELECT record FROM phone_loan_assets
        WHERE jsonb_typeof(record->'currentLoan') = 'object' OR record->>'status' = 'borrowed' ORDER BY id`);
      const events = buildEvents(result.rows.map(row => row.record));
      await this.insertEvents(client, events);
      await client.query("UPDATE phone_loan_reminder_runs SET event_count = $2 WHERE run_date = $1",
        [date, events.length]);
      return events.length;
    });
  }

  async pending(): Promise<PhoneLoanEvent[]> {
    const result = await this.database.query<{ event: PhoneLoanEvent }>(
      "SELECT event FROM phone_loan_outbox WHERE dispatched_at IS NULL ORDER BY created_at, id");
    return result.rows.map(row => row.event);
  }

  async markDispatched(id: string): Promise<void> {
    await this.database.query(
      "UPDATE phone_loan_outbox SET dispatched_at = now() WHERE id = $1 AND dispatched_at IS NULL", [id]);
  }

  private async insertAction(client: SqlExecutor, record: AssetRecord, action: PhoneLoanAction): Promise<void> {
    if (action.snapshot) {
      await client.query(`INSERT INTO phone_loan_actions (asset_id, version, kind, actor_id, action_date, snapshot)
        VALUES ($1, $2, $3, $4, $5, $6)`,
        [record.id, record.version, action.kind, action.actorId, action.date, action.snapshot]);
      return;
    }
    await client.query(
      "INSERT INTO phone_loan_actions (asset_id, version, kind, actor_id, action_date) VALUES ($1, $2, $3, $4, $5)",
      [record.id, record.version, action.kind, action.actorId, action.date]);
  }

  private async insertEvents(client: SqlExecutor, events: PhoneLoanEvent[]): Promise<void> {
    if (events.length === 0) return;
    await client.query(`INSERT INTO phone_loan_outbox (id, event)
      SELECT value->>'id', value FROM jsonb_array_elements($1::jsonb)`, [JSON.stringify(events)]);
  }

  private transaction<T>(run: (client: SqlExecutor) => Promise<T>): Promise<T> {
    return this.database.withConnection(async client => {
      await client.query("BEGIN ISOLATION LEVEL READ COMMITTED");
      try {
        const result = await run(client);
        await client.query("COMMIT");
        return result;
      } catch (error) {
        await client.query("ROLLBACK").catch(() => undefined);
        throw error;
      }
    });
  }
}
