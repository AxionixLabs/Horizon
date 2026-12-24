import type { PostgresDatabase } from "../storage/database.js";

/** 序列号 -> 资产 id 的映射；序列号只用于查重，不出现在台账视图里。 */
export interface DeviceSerialRepository {
  find(serial: string): Promise<string | undefined>;
  save(serial: string, assetId: string): Promise<void>;
  deleteByAssetIds(assetIds: readonly string[]): Promise<void>;
}

export class InMemoryDeviceSerialRepository implements DeviceSerialRepository {
  private readonly serials = new Map<string, string>();

  async find(serial: string): Promise<string | undefined> {
    return this.serials.get(serial);
  }

  async save(serial: string, assetId: string): Promise<void> {
    if (this.serials.has(serial)) {
      const error = new Error("device serial already exists") as Error & { code?: string };
      error.code = "23505";
      throw error;
    }
    this.serials.set(serial, assetId);
  }

  async deleteByAssetIds(assetIds: readonly string[]): Promise<void> {
    const deletedAssetIds = new Set(assetIds);
    for (const [serial, assetId] of this.serials) {
      if (deletedAssetIds.has(assetId)) this.serials.delete(serial);
    }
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
    // 不使用 ON CONFLICT DO NOTHING：并发上报时必须让唯一约束报错，由业务层转换为 409。
    await this.database.query(
      "INSERT INTO device_asset_serials (serial, asset_id) VALUES ($1, $2)",
      [serial, assetId]);
  }

  async deleteByAssetIds(assetIds: readonly string[]): Promise<void> {
    if (assetIds.length === 0) return;
    await this.database.query(
      "DELETE FROM device_asset_serials WHERE asset_id = ANY($1::text[])",
      [assetIds]);
  }
}
