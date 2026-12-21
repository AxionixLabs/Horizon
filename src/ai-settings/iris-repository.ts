import type { PostgresDatabase } from "../storage/database.js";
import type { IrisConfig } from "./iris-config.js";

type StoredConfig = IrisConfig & { encryptedKey?: string };
interface Row { revision: number; settings: StoredConfig }
export interface IrisRepository {
  read(): Promise<Row | undefined>;
  save(revision: number, settings: StoredConfig): Promise<Row | undefined>;
}

export class MemoryIrisRepository implements IrisRepository {
  private row?: Row;
  async read() { return structuredClone(this.row); }
  async save(revision: number, settings: StoredConfig) {
    if (revision !== (this.row?.revision ?? 0)) return undefined;
    this.row = { revision: revision + 1, settings: structuredClone(settings) };
    return this.read();
  }
}

export class PostgresIrisRepository implements IrisRepository {
  constructor(private readonly db: PostgresDatabase) {}
  async read() {
    const result = await this.db.query<Row>("SELECT revision, settings FROM iris_ai_settings WHERE singleton");
    return result.rows[0];
  }
  async save(revision: number, settings: StoredConfig) {
    const result = revision === 0
      ? await this.db.query<Row>("INSERT INTO iris_ai_settings (revision, settings) VALUES (1, $1) ON CONFLICT DO NOTHING RETURNING revision, settings", [settings])
      : await this.db.query<Row>("UPDATE iris_ai_settings SET settings = $1, revision = revision + 1, updated_at = now() WHERE singleton AND revision = $2 RETURNING revision, settings", [settings, revision]);
    return result.rows[0];
  }
}
