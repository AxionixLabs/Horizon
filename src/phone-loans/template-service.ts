import { PhoneLoanError } from "./errors.js";
import type { NotificationTemplateRepository, StoredNotificationTemplate } from "./template-repository.js";
import {
  defaultNotificationTemplate, DEFAULT_OVERDUE_FREQUENCY, isNotificationTemplateKey,
  normalizeNotificationTemplate, normalizeOverdueFrequency, NOTIFICATION_TEMPLATE_KEYS,
  type NotificationTemplate, type NotificationTemplateKey, type OverdueFrequency,
} from "./templates.js";

export interface NotificationTemplatePage {
  templates: NotificationTemplate[];
  frequency: OverdueFrequency;
}

export class PhoneLoanTemplateService {
  constructor(private readonly repository: NotificationTemplateRepository,
    private readonly clock: () => Date = () => new Date()) {}

  async page(): Promise<NotificationTemplatePage> {
    const stored = new Map((await this.repository.list()).map(template => [template.key, template]));
    const templates = NOTIFICATION_TEMPLATE_KEYS.map(key => {
      const row = stored.get(key);
      return row
        ? { key: row.key, title: row.title, body: row.body, updatedAt: row.updatedAt }
        : defaultNotificationTemplate(key);
    });
    const overdue = stored.get("overdue");
    return {
      templates,
      frequency: overdue
        ? { mode: overdue.frequencyMode, n: overdue.frequencyN }
        : { ...DEFAULT_OVERDUE_FREQUENCY },
    };
  }

  async current(key: NotificationTemplateKey): Promise<StoredNotificationTemplate> {
    const stored = await this.repository.read(key);
    if (stored) return stored;
    const template = defaultNotificationTemplate(key);
    return { ...template, frequencyMode: DEFAULT_OVERDUE_FREQUENCY.mode, frequencyN: DEFAULT_OVERDUE_FREQUENCY.n };
  }

  /** P02 不做版本冲突：校验通过后直接覆盖，最后保存生效。 */
  async save(key: NotificationTemplateKey, input: Record<string, unknown>, actorId: string): Promise<NotificationTemplatePage> {
    if (!isNotificationTemplateKey(key)) throw new PhoneLoanError("not_found", "通知模板不存在");
    const draft = normalizeNotificationTemplate(key, input);
    const existing = key === "overdue" ? await this.repository.read("overdue") : undefined;
    const frequency = key === "overdue"
      ? normalizeOverdueFrequency(input.frequency)
      : existing
        ? { mode: existing.frequencyMode, n: existing.frequencyN }
        : { ...DEFAULT_OVERDUE_FREQUENCY };
    await this.repository.upsert({
      key, ...draft, frequencyMode: frequency.mode, frequencyN: frequency.n,
      updatedAt: this.clock().toISOString(), updatedBy: actorId,
    });
    return this.page();
  }
}
