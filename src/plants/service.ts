import type { ApiPrincipal } from "../core/http-routes.js";
import { hasPermission } from "../security/types.js";
import { archivePlant, careDue, changeCarePlan, configurePlant, newPlant, parsePlantId, parseCareRecord, PlantError, registerCare, shenzhenDate } from "./model.js";
import type { PlantRepository } from "./repository.js";
import { SCHEDULED_CARE_KINDS, type Plant, type CareRecord } from "./types.js";

export class PlantAccessError extends Error {
  constructor(readonly status: 401 | 403, message: string) { super(message); }
}
function authorize(principal: ApiPrincipal | undefined, permission: "plants:read" | "plants:care" | "plants:manage" = "plants:read"): ApiPrincipal {
  if (principal?.kind !== "user") throw new PlantAccessError(401, "请使用平台账号登录");
  if (principal.passwordChangeRequired || !hasPermission(principal, "plants:read") || !hasPermission(principal, permission)) throw new PlantAccessError(403, "当前账号没有所需植物养护权限");
  return principal;
}
function input(value: unknown, allowed: readonly string[]): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new PlantError(400, "请求格式无效");
  const body = value as Record<string, unknown>;
  if (Object.keys(body).some(key => !allowed.includes(key))) throw new PlantError(400, "不允许提交未知字段");
  return body;
}
function revision(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1) throw new PlantError(400, "植物版本无效");
  return value;
}
function view(plant: Plant, today: string) {
  return { ...plant, due: Object.fromEntries(SCHEDULED_CARE_KINDS.map(kind => [kind, careDue(plant, kind, today)])) };
}
export class PlantService {
  constructor(private readonly repository: PlantRepository, private readonly clock = () => new Date()) {}
  async list(principal?: ApiPrincipal, archived = false) {
    authorize(principal);
    const today = shenzhenDate(this.clock());
    return { today, plants: (await this.repository.list(archived)).map(p => view(p, today)) };
  }
  async create(principal: ApiPrincipal | undefined, value: unknown) {
    authorize(principal, "plants:manage");
    const body = input(value, ["id", "config"]), now = this.clock();
    return view(await this.repository.create(newPlant(parsePlantId(body.id), body.config, now)), shenzhenDate(now));
  }
  async configure(principal: ApiPrincipal | undefined, id: string, value: unknown) {
    authorize(principal, "plants:manage");
    const body = input(value, ["revision", "config"]), version = revision(body.revision), now = this.clock();
    const result = await this.repository.change(parsePlantId(id), undefined, plant => ({ plant: configurePlant(plant, version, body.config, now) }));
    return view(result.plant, shenzhenDate(now));
  }
  async plan(principal: ApiPrincipal | undefined, id: string, kind: string, value: unknown) {
    authorize(principal, "plants:care");
    const scheduled = SCHEDULED_CARE_KINDS.find(item => item === kind);
    if (!scheduled) throw new PlantError(400, "养护类型无效");
    const body = input(value, ["revision", "plan"]), version = revision(body.revision), now = this.clock();
    const result = await this.repository.change(parsePlantId(id), undefined, plant => ({ plant: changeCarePlan(plant, version, scheduled, body.plan, now) }));
    return view(result.plant, shenzhenDate(now));
  }
  async care(principal: ApiPrincipal | undefined, id: string, value: unknown) {
    const user = authorize(principal, "plants:care");
    const body = input(value, ["revision", "record"]), version = revision(body.revision), now = this.clock();
    const normalized = parseCareRecord(body.record, shenzhenDate(now));
    let receipt: CareRecord | undefined;
    const result = await this.repository.change(parsePlantId(id), normalized.id, (plant, previous) => {
      const registered = registerCare(plant, version, user.id, normalized, now, previous);
      receipt = registered.record;
      return registered.replay ? { plant: registered.plant } : { plant: registered.plant, record: registered.record };
    });
    if (!receipt) throw new Error("养护回执缺失");
    return { plant: view(result.plant, shenzhenDate(now)), record: receipt, replay: !result.record };
  }
  async archive(principal: ApiPrincipal | undefined, id: string, value: unknown) {
    authorize(principal, "plants:manage");
    const body = input(value, ["revision"]), version = revision(body.revision), now = this.clock();
    const result = await this.repository.change(parsePlantId(id), undefined, plant => ({ plant: archivePlant(plant, version, now) }));
    return view(result.plant, shenzhenDate(now));
  }
  async records(principal: ApiPrincipal | undefined, id: string, limit = 50, offset = 0) {
    authorize(principal);
    if (!Number.isInteger(limit) || limit < 1 || limit > 100 || !Number.isSafeInteger(offset) || offset < 0 || offset > 1000000) throw new PlantError(400, "分页参数无效");
    id = parsePlantId(id);
    if (!await this.repository.find(id)) throw new PlantError(404, "植物不存在");
    const records = await this.repository.records(id, limit + 1, offset);
    return { records: records.slice(0, limit), nextOffset: records.length > limit ? offset + limit : null };
  }
}
