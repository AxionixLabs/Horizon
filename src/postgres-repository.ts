import { Pool } from "pg";
import type { Channel, DeliveryRecord, Repository, Webhook } from "./domain.js";

export class PostgresRepository implements Repository {
  private readonly pool: Pool;

  constructor(connectionString: string) {
    this.pool = new Pool({ connectionString, max: 10 });
  }

  async initialize(): Promise<void> {
    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS channels (
        id uuid PRIMARY KEY, name text NOT NULL, kind text NOT NULL CHECK (kind IN ('http', 'dingtalk')),
        enabled boolean NOT NULL DEFAULT true, config jsonb NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE TABLE IF NOT EXISTS webhooks (
        id uuid PRIMARY KEY, name text NOT NULL, key text UNIQUE NOT NULL, secret text NOT NULL,
        enabled boolean NOT NULL DEFAULT true, channel_ids jsonb NOT NULL DEFAULT '[]',
        event_allowlist jsonb NOT NULL DEFAULT '[]',
        provider text NOT NULL DEFAULT 'relay', formatter text NOT NULL DEFAULT 'generic',
        created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE TABLE IF NOT EXISTS delivery_logs (
        seq bigserial PRIMARY KEY, job_id uuid NOT NULL, notification_id uuid NOT NULL,
        channel_id uuid NOT NULL, attempt integer NOT NULL, status text NOT NULL,
        status_code integer, error text, created_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE INDEX IF NOT EXISTS delivery_logs_notification_idx
        ON delivery_logs (notification_id, created_at);
      ALTER TABLE webhooks ADD COLUMN IF NOT EXISTS provider text NOT NULL DEFAULT 'relay';
      ALTER TABLE webhooks ADD COLUMN IF NOT EXISTS formatter text NOT NULL DEFAULT 'generic';
      DO $$ BEGIN
        IF EXISTS (
          SELECT 1 FROM pg_constraint
          WHERE conrelid = 'channels'::regclass AND conname = 'channels_kind_check'
            AND pg_get_constraintdef(oid) NOT LIKE '%dingtalk%'
        ) THEN
          ALTER TABLE channels DROP CONSTRAINT channels_kind_check;
          ALTER TABLE channels ADD CONSTRAINT channels_kind_check CHECK (kind IN ('http', 'dingtalk'));
        END IF;
      END $$;
    `);
  }

  async close(): Promise<void> { await this.pool.end(); }

  async getWebhookByKey(key: string): Promise<Webhook | null> {
    const result = await this.pool.query("SELECT * FROM webhooks WHERE key = $1 AND enabled = true", [key]);
    const row = result.rows[0];
    return row ? {
      id: row.id, name: row.name, key: row.key, secret: row.secret, enabled: row.enabled,
      channelIds: row.channel_ids, eventAllowlist: row.event_allowlist,
      provider: row.provider, formatter: row.formatter,
    } : null;
  }

  async getChannel(id: string): Promise<Channel | null> {
    const result = await this.pool.query("SELECT * FROM channels WHERE id = $1 AND enabled = true", [id]);
    const row = result.rows[0];
    return row ? { id: row.id, name: row.name, kind: row.kind, enabled: row.enabled, config: row.config } : null;
  }

  async saveWebhook(webhook: Webhook): Promise<void> {
    await this.pool.query(`
      INSERT INTO webhooks (id, name, key, secret, enabled, channel_ids, event_allowlist, provider, formatter)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
      ON CONFLICT (id) DO UPDATE SET name=$2,key=$3,secret=$4,enabled=$5,
        channel_ids=$6,event_allowlist=$7,provider=$8,formatter=$9,updated_at=now()
    `, [webhook.id, webhook.name, webhook.key, webhook.secret, webhook.enabled,
      JSON.stringify(webhook.channelIds), JSON.stringify(webhook.eventAllowlist),
      webhook.provider ?? "relay", webhook.formatter ?? "generic"]);
  }

  async saveChannel(channel: Channel): Promise<void> {
    await this.pool.query(`
      INSERT INTO channels (id, name, kind, enabled, config) VALUES ($1,$2,$3,$4,$5)
      ON CONFLICT (id) DO UPDATE SET name=$2,kind=$3,enabled=$4,config=$5,updated_at=now()
    `, [channel.id, channel.name, channel.kind, channel.enabled, JSON.stringify(channel.config)]);
  }

  async appendDelivery(record: DeliveryRecord): Promise<void> {
    await this.pool.query(`
      INSERT INTO delivery_logs (job_id, notification_id, channel_id, attempt, status, status_code, error, created_at)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
    `, [record.jobId, record.notificationId, record.channelId, record.attempt, record.status,
      record.statusCode ?? null, record.error ?? null, record.createdAt]);
  }

  async listDeliveries(notificationId: string): Promise<DeliveryRecord[]> {
    const result = await this.pool.query(`
      SELECT job_id,notification_id,channel_id,attempt,status,status_code,error,created_at
      FROM delivery_logs WHERE notification_id=$1 ORDER BY created_at ASC
    `, [notificationId]);
    return result.rows.map((row) => ({
      jobId: row.job_id, notificationId: row.notification_id, channelId: row.channel_id,
      attempt: row.attempt, status: row.status, statusCode: row.status_code ?? undefined,
      error: row.error ?? undefined, createdAt: row.created_at.toISOString(),
    }));
  }
}
