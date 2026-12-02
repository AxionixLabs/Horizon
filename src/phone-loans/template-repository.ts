import type { PostgresDatabase } from "../storage/database.js";
import type { NotificationTemplate, NotificationTemplateKey, OverdueFrequencyMode } from "./templates.js";

/** 存储行：正文之外还带超期模板的全局频率。 */
export interface StoredNotificationTemplate extends NotificationTemplate {
  frequencyMode: OverdueFrequencyMode;
  frequencyN: number;
}

export interface NotificationTemplateRepository {
  list(): Promise<StoredNotificationTemplate[]>;
  read(key: NotificationTemplateKey): Promise<StoredNotificationTemplate | undefined>;
  upsert(template: StoredNotificationTemplate): Promise<void>;
}

export class InMemoryNotificationTemplateRepository implements NotificationTemplateRepository {
  private readonly templates = new Map<NotificationTemplateKey, StoredNotificationTemplate>();

  async list(): Promise<StoredNotificationTemplate[]> {
    return [...this.templates.values()].map(template => structuredClone(template));
  }

  async read(key: NotificationTemplateKey): Promise<StoredNotificationTemplate | undefined> {
    return structuredClone(this.templates.get(key));
  }

  async upsert(template: StoredNotificationTemplate): Promise<void> {
    this.templates.set(template.key, structuredClone(template));
  }
}

interface TemplateRow {
  template_key: NotificationTemplateKey;
  title: string;
  body: string;
  frequency_mode: OverdueFrequencyMode;
  frequency_n: number;
  updated_at: Date | string;
  updated_by: string;
}

function toTemplate(row: TemplateRow): StoredNotificationTemplate {
  return {
    key: row.template_key, title: row.title, body: row.body,
    frequencyMode: row.frequency_mode, frequencyN: row.frequency_n,
    updatedAt: new Date(row.updated_at).toISOString(), updatedBy: row.updated_by,
  };
}

export class PostgresNotificationTemplateRepository implements NotificationTemplateRepository {
  constructor(private readonly database: Pick<PostgresDatabase, "query">) {}

  async list(): Promise<StoredNotificationTemplate[]> {
    const result = await this.database.query<TemplateRow>(
      `SELECT template_key, title, body, frequency_mode, frequency_n, updated_at, updated_by
       FROM asset_notification_templates ORDER BY template_key`);
    return result.rows.map(toTemplate);
  }

  async read(key: NotificationTemplateKey): Promise<StoredNotificationTemplate | undefined> {
    const result = await this.database.query<TemplateRow>(
      `SELECT template_key, title, body, frequency_mode, frequency_n, updated_at, updated_by
       FROM asset_notification_templates WHERE template_key = $1`, [key]);
    return result.rows[0] ? toTemplate(result.rows[0]) : undefined;
  }

  async upsert(template: StoredNotificationTemplate): Promise<void> {
    await this.database.query(
      `INSERT INTO asset_notification_templates
        (template_key, title, body, frequency_mode, frequency_n, updated_at, updated_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (template_key) DO UPDATE SET
         title = EXCLUDED.title, body = EXCLUDED.body,
         frequency_mode = EXCLUDED.frequency_mode, frequency_n = EXCLUDED.frequency_n,
         updated_at = EXCLUDED.updated_at, updated_by = EXCLUDED.updated_by`,
      [template.key, template.title, template.body, template.frequencyMode,
        template.frequencyN, template.updatedAt ?? new Date().toISOString(), template.updatedBy ?? "system"]);
  }
}
