import type { PostgresDatabase } from "../storage/database.js";

/** 序列号 -> 资产 id 的映射；序列号只用于查重，不出现在台账视图里。 */
export interface DeviceSerialRepository {
  find(serial: string): Promise<string | undefined>;
  save(serial: string, assetId: string): Promise<void>;
}

export class InMemoryDeviceSerialRepository implements DeviceSerialRepository {
  private readonly serials = new Map<string, string>();

  async find(serial: string): Promise<string | undefined> {
    return this.serials.get(serial);
  }

  async save(serial: string, assetId: string): Promise<void> {
    if (!this.serials.has(serial)) this.serials.set(serial, assetId);
  }
}

export class PostgresDeviceSerialRepository implements DeviceSerialRepository {
  constructor(private readonly database: PostgresDatabase) {}

  async find(serial: string): Promise<string | undefined> {
    const result = await this.database.query<{ asset_id: string }>(
      "SELECT asset_id FROM device_asset_serials WHERE serial = $1", [serial]);
    return result.rows[0]?.asset_id;
  }

  async save(serial: string, assetId: string): Promise<void> {
    await this.database.query(
      "INSERT INTO device_asset_serials (serial, asset_id) VALUES ($1, $2) ON CONFLICT (serial) DO NOTHING",
      [serial, assetId]);
  }
}
