import type { PostgresDatabase } from "../storage/database.js";
import type { AiCapabilitySetting } from "./types.js";

export interface AiSettingsRepository {
  get(id: string): Promise<AiCapabilitySetting>;
  save(id: string, enabled: boolean, revision: number): Promise<AiCapabilitySetting | undefined>;
}
export class InMemoryAiSettingsRepository implements AiSettingsRepository {
  private readonly settings = new Map<string, AiCapabilitySetting>();
  async get(id: string) { return { ...(this.settings.get(id) ?? { enabled: false, revision: 0 }) }; }
  async save(id: string, enabled: boolean, revision: number) {
    if ((this.settings.get(id)?.revision ?? 0) !== revision) return undefined;
    const next = { enabled, revision: revision + 1 };
    this.settings.set(id, next); return { ...next };
  }
}
export class PostgresAiSettingsRepository implements AiSettingsRepository {
  constructor(private readonly database: PostgresDatabase) {}
  async get(id: string): Promise<AiCapabilitySetting> {
    const result = await this.database.query<AiCapabilitySetting>("SELECT enabled, revision FROM ai_capability_settings WHERE id = $1", [id]);
    return result.rows[0] ?? { enabled: false, revision: 0 };
  }
  async save(id: string, enabled: boolean, revision: number): Promise<AiCapabilitySetting | undefined> {
    // A stale form cannot undo another administrator's change, including the first insert.
    const result = revision === 0
      ? await this.database.query<AiCapabilitySetting>("INSERT INTO ai_capability_settings (id, enabled, revision) VALUES ($1, $2, 1) ON CONFLICT DO NOTHING RETURNING enabled, revision", [id, enabled])
      : await this.database.query<AiCapabilitySetting>("UPDATE ai_capability_settings SET enabled = $2, revision = revision + 1, updated_at = now() WHERE id = $1 AND revision = $3 RETURNING enabled, revision", [id, enabled, revision]);
    return result.rows[0];
  }
}
