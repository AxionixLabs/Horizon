import type { PostgresDatabase, SqlExecutor } from "../storage/database.js";
import { ImeiConflictError, isUniqueViolation } from "./errors.js";
import type { AssetRecord, PhoneLoanAction, PhoneLoanEvent, StoredAssetRecord } from "./types.js";

type ReminderEvents = (records: readonly StoredAssetRecord[]) => PhoneLoanEvent[];

/** 同一台设备可录入多个号码，短编号和普通序列号不参与 IMEI 查重。 */
function imeiTokens(value?: string): string[] {
  return [...new Set((value ?? "").split(/\D+/).filter(token => /^\d{14,16}$/.test(token)))].sort();
}

/** 按待发快照保留仍有设备的使用人，避免清掉同一人其他设备的提醒。 */
function removeDevices(event: PhoneLoanEvent, removed: ReadonlySet<string>): PhoneLoanEvent {
  const devices = event.devices.filter(device => !removed.has(device.id));
  if (devices.length === event.devices.length) return event;
  const users = new Set(devices.map(device => device.userId));
  return { ...event, devices, recipientIds: event.recipientIds.filter(id => users.has(id)) };
}

/** 转义 LIKE 通配符，保证关键词中的 %、_ 按普通字符匹配。 */
function escapeLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, "\\$&");
}

/** 管理端列表下推到 PostgreSQL 的过滤、排序和分页参数。 */
export interface PhoneLoanPageQuery {
  date: string;
  page: number;
  pageSize: number;
  categories: readonly string[];
  statuses: readonly string[];
  borrowTypes: readonly string[];
  userIds: readonly string[];
  keyword?: string;
  keywordUserIds: readonly string[];
}

export interface PhoneLoanPageResult {
  items: StoredAssetRecord[];
  total: number;
}

export interface PhoneLoanRepository {
  list(): Promise<StoredAssetRecord[]>;
  queryPage?(query: PhoneLoanPageQuery): Promise<PhoneLoanPageResult>;
  read(id: string): Promise<StoredAssetRecord | undefined>;
  findByImei(imei: string): Promise<StoredAssetRecord | undefined>;
  nextSystemAssetId(): Promise<string>;
  wasReturn(id: string, version: number): Promise<boolean>;
  create(record: AssetRecord, action: PhoneLoanAction): Promise<void>;
  removeMany(ids: readonly string[]): Promise<string[]>;
  compareAndSwap(record: AssetRecord, previous: AssetRecord, action: PhoneLoanAction, event?: PhoneLoanEvent): Promise<boolean>;
  freezeReminders(date: string, buildEvents: ReminderEvents): Promise<number>;
  pending(): Promise<PhoneLoanEvent[]>;
  markDispatched(id: string): Promise<void>;
}

export class InMemoryPhoneLoanRepository implements PhoneLoanRepository {
  private readonly records = new Map<string, StoredAssetRecord>();
  private readonly imeiOwners = new Map<string, string>();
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

  async findByImei(imei: string): Promise<StoredAssetRecord | undefined> {
    const id = this.imeiOwners.get(imei);
    return id ? this.read(id) : undefined;
  }

  private replaceImeis(id: string, previous?: string, next?: string): void {
    if (previous === next) return;
    const tokens = imeiTokens(next);
    for (const token of tokens) {
      const owner = this.imeiOwners.get(token);
      if (owner && owner !== id) throw new ImeiConflictError();
    }
    for (const token of imeiTokens(previous)) this.imeiOwners.delete(token);
    for (const token of tokens) this.imeiOwners.set(token, id);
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
    this.replaceImeis(record.id, undefined, record.imei);
    this.records.set(record.id, structuredClone(record));
    this.actions.set(`${record.id}/${record.version}`, structuredClone(action));
  }

  async removeMany(ids: readonly string[]): Promise<string[]> {
    const removed = new Set<string>();
    for (const id of ids) {
      const record = this.records.get(id);
      if (!record) continue;
      this.replaceImeis(id, record.imei, undefined);
      this.records.delete(id);
      for (const key of this.actions.keys()) if (key.startsWith(`${id}/`)) this.actions.delete(key);
      removed.add(id);
    }
    for (const [eventId, entry] of this.outbox) {
      if (entry.dispatched) continue;
      entry.event = removeDevices(entry.event, removed);
      if (!entry.event.devices.length) this.outbox.delete(eventId);
    }
    return [...removed];
  }

  async compareAndSwap(record: AssetRecord, previous: AssetRecord, action: PhoneLoanAction,
    event?: PhoneLoanEvent): Promise<boolean> {
    if (this.records.get(record.id)?.version !== previous.version) return false;
    this.replaceImeis(record.id, previous.imei, record.imei);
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

  async queryPage(query: PhoneLoanPageQuery): Promise<PhoneLoanPageResult> {
    const params: unknown[] = [];
    const push = (value: unknown): number => {
      params.push(value);
      return params.length;
    };
    const conditions: string[] = [];

    if (query.categories.length > 0) {
      const index = push(query.categories);
      conditions.push(`b.category = ANY($${index}::text[])`);
    }
    if (query.borrowTypes.length > 0) {
      const index = push(query.borrowTypes);
      conditions.push(`b.user_id IS NOT NULL AND b.borrow_type = ANY($${index}::text[])`);
    }
    if (query.userIds.length > 0) {
      const index = push(query.userIds);
      conditions.push(`b.user_id = ANY($${index}::text[])`);
    }
    if (query.statuses.length > 0) {
      const statusClauses = query.statuses.map(status => {
        if (status === "available") return "b.user_id IS NULL";
        if (status === "borrowed") return "b.user_id IS NOT NULL";
        return `b.user_id IS NOT NULL
          AND b.borrow_type = 'external'
          AND b.due_date IS NOT NULL
          AND b.due_date < $${push(query.date)}::text`;
      });
      conditions.push(`(${statusClauses.join(" OR ")})`);
    }
    if (query.keyword) {
      const likeIndex = push(`%${escapeLikePattern(query.keyword)}%`);
      const keywordUserIndex = push(query.keywordUserIds);
      conditions.push(`(
        b.search_text LIKE $${likeIndex} ESCAPE '\\'
        OR b.user_id = ANY($${keywordUserIndex}::text[])
      )`);
    }

    const limitIndex = push(query.pageSize);
    const offsetIndex = push((query.page - 1) * query.pageSize);
    const where = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
    const result = await this.database.query<{ items: StoredAssetRecord[]; total: string }>(`
      WITH base AS (
        SELECT
          a.id,
          a.record,
          COALESCE(
            NULLIF(a.record->'currentLoan'->>'userId', ''),
            NULLIF(a.record->>'borrowerId', ''),
            NULLIF(a.record->>'userId', '')
          ) AS user_id,
          COALESCE(
            NULLIF(a.record->'currentLoan'->>'borrowType', ''),
            CASE WHEN a.record->>'dueDate' IS NOT NULL THEN 'external' ELSE 'internal' END
          ) AS borrow_type,
          COALESCE(
            NULLIF(a.record->'currentLoan'->>'dueDate', ''),
            a.record->>'dueDate'
          ) AS due_date,
          COALESCE(NULLIF(a.record->>'category', ''), 'phone') AS category,
          lower(concat_ws(' ',
            COALESCE(a.record->>'brand', ''),
            COALESCE(a.record->>'model', a.record->>'name', ''),
            COALESCE(a.record->>'imei', ''),
            COALESCE(a.record->>'systemAssetId', '')
          )) AS search_text
        FROM phone_loan_assets AS a
      ), matches AS (
        SELECT b.record, b.id FROM base AS b ${where}
      ), page AS (
        SELECT record FROM matches
        ORDER BY record->>'createdAt' DESC NULLS LAST, id ASC
        LIMIT $${limitIndex} OFFSET $${offsetIndex}
      )
      -- 删除末页最后一条后，空页仍须返回总数，前端才能跳回最后一个有效页。
      SELECT (SELECT count(*) FROM matches) AS total, COALESCE(jsonb_agg(record), '[]'::jsonb) AS items
      FROM page
    `, params);

    return {
      items: result.rows[0]?.items ?? [],
      total: Number(result.rows[0]?.total ?? 0),
    };
  }

  async read(id: string): Promise<StoredAssetRecord | undefined> {
    const result = await this.database.query<{ record: StoredAssetRecord }>(
      "SELECT record FROM phone_loan_assets WHERE id = $1", [id]);
    return result.rows[0]?.record;
  }

  async findByImei(imei: string): Promise<StoredAssetRecord | undefined> {
    const result = await this.database.query<{ record: StoredAssetRecord }>(`
      SELECT a.record
      FROM device_asset_imeis AS i
      JOIN phone_loan_assets AS a ON a.id = i.asset_id
      WHERE i.imei = $1
      LIMIT 1
    `, [imei]);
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
      // 新资产必须占用 IMEI 唯一索引；并发上报时由数据库约束拦截，事务整体回滚。
      await this.insertImeis(client, record.id, imeiTokens(record.imei));
    });
  }

  async removeMany(ids: readonly string[]): Promise<string[]> {
    if (!ids.length) return [];
    return this.transaction(async client => {
      // 固定锁定顺序，避免清理待发提醒期间同一设备又被借出。
      const locked = await client.query<{ id: string }>(
        "SELECT id FROM phone_loan_assets WHERE id = ANY($1::text[]) ORDER BY id FOR UPDATE", [ids]);
      const deletedIds = locked.rows.map(row => row.id);
      if (!deletedIds.length) return [];
      const removed = new Set(deletedIds);

      const affected = await client.query<{ id: string; event: PhoneLoanEvent }>(`
        SELECT id, event FROM phone_loan_outbox
        WHERE dispatched_at IS NULL AND EXISTS (
          SELECT 1 FROM jsonb_array_elements(event->'devices') AS device
          WHERE device->>'id' = ANY($1::text[])
        )
        ORDER BY id FOR UPDATE
      `, [deletedIds]);
      for (const row of affected.rows) {
        const event = removeDevices(row.event, removed);
        if (event.devices.length) {
          await client.query("UPDATE phone_loan_outbox SET event = $2 WHERE id = $1", [row.id, event]);
        } else {
          await client.query("DELETE FROM phone_loan_outbox WHERE id = $1", [row.id]);
        }
      }

      await client.query("DELETE FROM phone_loan_actions WHERE asset_id = ANY($1::text[])", [deletedIds]);
      await client.query("DELETE FROM phone_loan_assets WHERE id = ANY($1::text[])", [deletedIds]);
      return deletedIds;
    });
  }

  async compareAndSwap(record: AssetRecord, previous: AssetRecord, action: PhoneLoanAction,
    event?: PhoneLoanEvent): Promise<boolean> {
    return this.transaction(async client => {
      const result = await client.query(
        "UPDATE phone_loan_assets SET version = $3, record = $4 WHERE id = $1 AND version = $2",
        [record.id, previous.version, record.version, record]);
      if (result.rowCount !== 1) return false;
      await this.insertAction(client, record, action);
      // 只同步资料中实际增删的号码，借还和未改动的历史重号不影响归属。
      if (previous.imei !== record.imei) {
        const before = imeiTokens(previous.imei);
        const after = imeiTokens(record.imei);
        await client.query("DELETE FROM device_asset_imeis WHERE asset_id = $1 AND NOT (imei = ANY($2::text[]))",
          [record.id, after]);
        await this.insertImeis(client, record.id, after.filter(token => !before.includes(token)));
      }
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

  private async insertImeis(client: SqlExecutor, assetId: string, tokens: string[]): Promise<void> {
    if (!tokens.length) return;
    try {
      await client.query(`
        INSERT INTO device_asset_imeis (imei, asset_id)
        SELECT token, $2 FROM unnest($1::text[]) AS token
      `, [tokens, assetId]);
    } catch (error) {
      if (isUniqueViolation(error)) throw new ImeiConflictError();
      throw error;
    }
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
