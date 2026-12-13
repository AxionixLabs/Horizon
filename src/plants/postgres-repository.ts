import type { SqlExecutor } from "../storage/database.js";
import { PlantError } from "./model.js";
import type { PlantRepository, PlantChange } from "./repository.js";
import type { Plant, CareRecord } from "./types.js";

type Database = SqlExecutor & { withConnection<T>(run: (client: SqlExecutor) => Promise<T>): Promise<T> };

function translate(error: unknown): never {
  if (error && typeof error === "object" && "code" in error && error.code === "23505") {
    const constraint = "constraint" in error ? error.constraint : undefined;
    if (constraint === "plants_active_site") throw new PlantError(409, "种植位置已被占用");
    if (constraint === "plants_pkey" || constraint === "plant_care_records_pkey") throw new PlantError(409, "记录标识已存在，请重新读取");
  }
  throw error;
}

export class PostgresPlantRepository implements PlantRepository {
  constructor(private readonly database: Database) {}
  async list(includeArchived = false): Promise<Plant[]> {
    const result = await this.database.query<{ data: Plant }>("SELECT data FROM plants WHERE ($1::boolean OR archived_at IS NULL) ORDER BY id", [includeArchived]);
    return result.rows.map(row => row.data);
  }
  async find(id: string): Promise<Plant | undefined> {
    const result = await this.database.query<{ data: Plant }>("SELECT data FROM plants WHERE id = $1", [id]);
    return result.rows[0]?.data;
  }
  async create(plant: Plant): Promise<Plant> {
    try {
      await this.database.query("INSERT INTO plants(id, grove_id, site_id, archived_at, data) VALUES ($1,$2,$3,$4,$5::jsonb)", [plant.id, plant.location.groveId, plant.location.siteId, plant.archivedAt, JSON.stringify(plant)]);
      return structuredClone(plant);
    } catch (error) { return translate(error); }
  }
  async change(id: string, recordId: string | undefined, apply: (plant: Plant, previous?: CareRecord) => PlantChange): Promise<PlantChange> {
    return this.database.withConnection(async client => {
      await client.query("BEGIN");
      try {
        const result = await client.query<{ data: Plant }>("SELECT data FROM plants WHERE id = $1 FOR UPDATE", [id]);
        const before = result.rows[0]?.data;
        if (!before) throw new PlantError(404, "植物不存在");
        const previous = recordId === undefined ? undefined : (await client.query<{ data: CareRecord }>("SELECT data FROM plant_care_records WHERE plant_id = $1 AND id = $2", [id, recordId])).rows[0]?.data;
        const change = apply(structuredClone(before), structuredClone(previous));
        if (change.plant.id !== id || (change.record && (change.record.plantId !== id || change.record.id !== recordId || previous))) throw new Error("植物仓储变更契约无效");
        if (change.plant.revision !== before.revision) {
          const p = change.plant;
          await client.query("UPDATE plants SET grove_id=$2, site_id=$3, archived_at=$4, data=$5::jsonb WHERE id=$1", [id, p.location.groveId, p.location.siteId, p.archivedAt, JSON.stringify(p)]);
        }
        if (change.record) {
          const r = change.record;
          await client.query("INSERT INTO plant_care_records(plant_id,id,care_date,data) VALUES ($1,$2,$3,$4::jsonb)", [id, r.id, r.date, JSON.stringify(r)]);
        }
        await client.query("COMMIT");
        return change;
      } catch (error) {
        await client.query("ROLLBACK").catch(() => undefined);
        return translate(error);
      }
    });
  }
  async records(id: string, limit?: number, offset = 0): Promise<CareRecord[]> {
    const result = await this.database.query<{ data: CareRecord }>("SELECT data FROM plant_care_records WHERE plant_id=$1 ORDER BY care_date DESC,id LIMIT $2 OFFSET $3", [id, limit ?? null, offset]);
    return result.rows.map(row => row.data);
  }
}
