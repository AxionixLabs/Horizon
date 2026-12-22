import type { PostgresDatabase } from "../storage/database.js";

export interface DeviceAssetClientSettingRow {
  accounts: string[];
  realnames: Record<string, string>;
  revision: number;
  updatedAt: string;
  updatedBy?: string;
}

export interface DeviceAssetClientSettingsRepository {
  read(): Promise<DeviceAssetClientSettingRow | undefined>;
  /** 乐观锁保存：revision 0 表示首次写入；冲突返回 undefined。 */
  save(revision: number, accounts: readonly string[], realnames: Readonly<Record<string, string>>,
    updatedBy: string): Promise<DeviceAssetClientSettingRow | undefined>;
}

export class InMemoryDeviceAssetClientSettingsRepository implements DeviceAssetClientSettingsRepository {
  private row?: DeviceAssetClientSettingRow;

  async read(): Promise<DeviceAssetClientSettingRow | undefined> {
    return this.row ? { ...this.row, accounts: [...this.row.accounts], realnames: { ...this.row.realnames } } : undefined;
  }

  async save(revision: number, accounts: readonly string[], realnames: Readonly<Record<string, string>>,
    updatedBy: string): Promise<DeviceAssetClientSettingRow | undefined> {
    if ((this.row?.revision ?? 0) !== revision) return undefined;
    this.row = { accounts: [...accounts], realnames: { ...realnames }, revision: revision + 1,
      updatedAt: new Date().toISOString(), updatedBy };
    return this.read();
  }
}

interface DatabaseRow {
  accounts: string[];
  realnames: Record<string, string> | null;
  revision: number;
  updated_by: string | null;
  updated_at: string | Date;
}

function fromDatabase(row: DatabaseRow): DeviceAssetClientSettingRow {
  return {
    accounts: [...row.accounts],
    realnames: row.realnames && typeof row.realnames === "object" && !Array.isArray(row.realnames)
      ? { ...row.realnames } : {},
    revision: row.revision,
    updatedAt: new Date(row.updated_at).toISOString(),
    ...(row.updated_by ? { updatedBy: row.updated_by } : {}),
  };
}

const RETURNING = "RETURNING revision, accounts, realnames, updated_by, updated_at";

export class PostgresDeviceAssetClientSettingsRepository implements DeviceAssetClientSettingsRepository {
  constructor(private readonly database: PostgresDatabase) {}

  async read(): Promise<DeviceAssetClientSettingRow | undefined> {
    const result = await this.database.query<DatabaseRow>(
      `SELECT revision, accounts, realnames, updated_by, updated_at FROM device_asset_client_settings WHERE singleton`);
    return result.rows[0] ? fromDatabase(result.rows[0]) : undefined;
  }

  async save(revision: number, accounts: readonly string[], realnames: Readonly<Record<string, string>>,
    updatedBy: string): Promise<DeviceAssetClientSettingRow | undefined> {
    const result = revision === 0
      ? await this.database.query<DatabaseRow>(
        `INSERT INTO device_asset_client_settings (revision, accounts, realnames, updated_by)
         VALUES (1, $1::text[], $2::jsonb, $3) ON CONFLICT (singleton) DO NOTHING ${RETURNING}`,
        [[...accounts], JSON.stringify(realnames), updatedBy])
      : await this.database.query<DatabaseRow>(
        `UPDATE device_asset_client_settings
         SET accounts = $1::text[], realnames = $2::jsonb, revision = revision + 1, updated_by = $3, updated_at = now()
         WHERE singleton AND revision = $4 ${RETURNING}`,
        [[...accounts], JSON.stringify(realnames), updatedBy, revision]);
    return result.rows[0] ? fromDatabase(result.rows[0]) : undefined;
  }
}
