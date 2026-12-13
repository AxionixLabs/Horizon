import { PlantError } from "./model.js";
import type { CareRecord, Plant } from "./types.js";

export interface PlantChange { plant: Plant; record?: CareRecord }
export interface PlantRepository {
  list(includeArchived?: boolean): Promise<Plant[]>;
  find(id: string): Promise<Plant | undefined>;
  create(plant: Plant): Promise<Plant>;
  /** 同一事务内读取植物及幂等记录、执行同步领域变更、检查位置冲突并提交。 */
  change(id: string, recordId: string | undefined, apply: (plant: Plant, previous?: CareRecord) => PlantChange): Promise<PlantChange>;
  records(id: string, limit?: number, offset?: number): Promise<CareRecord[]>;
}

/** 内存实现与生产仓储共享同步领域变更契约。 */
export class InMemoryPlantRepository implements PlantRepository {
  private readonly plants = new Map<string, Plant>();
  private readonly care = new Map<string, CareRecord>();
  private recordKey(id: string, recordId: string) { return id + ":" + recordId; }
  private checkLocation(plant: Plant) {
    if (plant.archivedAt) return;
    if ([...this.plants.values()].some(p => p.id !== plant.id && !p.archivedAt && p.location.groveId === plant.location.groveId && p.location.siteId === plant.location.siteId)) {
      throw new PlantError(409, "种植位置已被占用");
    }
  }
  async list(includeArchived = false): Promise<Plant[]> {
    return structuredClone([...this.plants.values()].filter(p => includeArchived || !p.archivedAt).sort((a, b) => a.id.localeCompare(b.id)));
  }
  async find(id: string): Promise<Plant | undefined> { return structuredClone(this.plants.get(id)); }
  async create(plant: Plant): Promise<Plant> {
    if (this.plants.has(plant.id)) throw new PlantError(409, "植物标识已存在");
    this.checkLocation(plant);
    this.plants.set(plant.id, structuredClone(plant));
    return structuredClone(plant);
  }
  async change(id: string, recordId: string | undefined, apply: (plant: Plant, previous?: CareRecord) => PlantChange): Promise<PlantChange> {
    const before = this.plants.get(id);
    if (!before) throw new PlantError(404, "植物不存在");
    const key = recordId === undefined ? undefined : this.recordKey(id, recordId);
    const previous = key === undefined ? undefined : this.care.get(key);
    const change = apply(structuredClone(before), structuredClone(previous));
    if (change.plant.id !== id || (change.record && (change.record.plantId !== id || change.record.id !== recordId || previous))) throw new Error("植物仓储变更契约无效");
    this.checkLocation(change.plant);
    // 先复制所有输出，再提交；同步回调期间不存在 await 或其他写入插入点。
    const result = structuredClone(change);
    const storedPlant = structuredClone(change.plant), storedRecord = structuredClone(change.record);
    this.plants.set(id, storedPlant);
    if (storedRecord && key !== undefined) this.care.set(key, storedRecord);
    return result;
  }
  async records(id: string, limit?: number, offset = 0): Promise<CareRecord[]> {
    return structuredClone([...this.care.values()].filter(r => r.plantId === id).sort((a, b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id)).slice(offset, limit === undefined ? undefined : offset + limit));
  }
}
