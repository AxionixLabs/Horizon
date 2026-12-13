import { calculateCareDue } from "./care-calendar.js";
import { isPlantingSiteId } from "./location.js";
import { CARE_KINDS, SCHEDULED_CARE_KINDS, type CarePlan, type CareRecord, type CareRecordInput, type Plant, type PlantConfig, type ScheduledCareKind } from "./types.js";

export class PlantError extends Error {
  constructor(readonly status: 400 | 404 | 409, message: string) { super(message); }
}
const bad = (message: string): never => { throw new PlantError(400, message); };
const conflict = (message: string): never => { throw new PlantError(409, message); };
function object(value: unknown, allowed: readonly string[]): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return bad("数据格式无效");
  const obj = value as Record<string, unknown>;
  if (Object.keys(obj).some(key => !allowed.includes(key))) return bad("不允许提交未知字段");
  return obj;
}
function string(value: unknown, limit: number, required = false): string {
  if (typeof value !== "string") return bad("文本格式无效");
  const result = value.trim();
  if ((required && !result) || result.length > limit || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(result)) return bad("文本为空、过长或包含非法字符");
  return result;
}
export function parsePlantId(value: unknown): string {
  if (typeof value !== "string" || !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(value)) return bad("标识无效");
  return value.toLowerCase();
}
export function parsePlantConfig(value: unknown): PlantConfig {
  const data = object(value, ["name", "species", "form", "location", "environment", "notes"]);
  const location = object(data.location, ["groveId", "siteId"]);
  if (typeof location.groveId !== "string" || !/^[a-z0-9][a-z0-9-]{0,39}$/.test(location.groveId) || !isPlantingSiteId(location.siteId)) return bad("种植位置无效");
  const form = data.form;
  if (form !== "broadleaf" && form !== "fern" && form !== "flower" && form !== "succulent" && form !== "other") return bad("植物形态无效");
  return { name: string(data.name, 80, true), species: data.species === null ? null : string(data.species, 120, true), form,
    location: { groveId: location.groveId, siteId: location.siteId }, environment: string(data.environment, 1000), notes: string(data.notes, 2000) };
}
export function shenzhenDate(now: Date): string {
  if (!Number.isFinite(now.getTime())) return bad("时间无效");
  const shifted = new Date(now.getTime() + 8 * 3600_000);
  const date = shifted.toISOString().slice(0, 10);
  try { calculateCareDue(date, null, null); } catch { return bad("时间超出范围"); }
  return date;
}
function checkDate(value: unknown, today: string): string {
  if (typeof value !== "string") return bad("养护日期无效");
  try { calculateCareDue(today, value, null); } catch { return bad("养护日期无效或晚于今天"); }
  return value;
}
export function parseCarePlan(value: unknown, today: string): CarePlan | null {
  if (value === null) return null;
  const input = object(value, ["intervalDays", "anchorDate"]);
  if (typeof input.intervalDays !== "number") return bad("养护周期无效");
  const anchorDate = input.anchorDate === null ? null : checkDate(input.anchorDate, today);
  try { calculateCareDue(today, anchorDate, input.intervalDays); } catch { return bad("养护周期或日期无效"); }
  return { intervalDays: input.intervalDays, anchorDate };
}
export function parseCareRecord(value: unknown, today: string): CareRecordInput {
  const input = object(value, ["id", "kind", "date", "notes"]);
  const kind = CARE_KINDS.find(item => item === input.kind);
  if (!kind) return bad("养护类型无效");
  return { id: parsePlantId(input.id), kind, date: checkDate(input.date, today), notes: string(input.notes, 2000) };
}
function editable(plant: Plant, revision: number) {
  if (!Number.isSafeInteger(revision) || revision < 1) bad("植物版本无效");
  if (plant.archivedAt) conflict("植物已归档");
  if (plant.revision !== revision) conflict("植物已更新，请重新读取");
  if (revision >= Number.MAX_SAFE_INTEGER) conflict("植物版本超出范围");
}
function changed(plant: Plant, now: Date): Plant {
  shenzhenDate(now);
  return { ...plant, revision: plant.revision + 1, updatedAt: now.toISOString() };
}
export function newPlant(id: string, input: unknown, now: Date): Plant {
  shenzhenDate(now);
  const config = parsePlantConfig(input);
  const timestamp = now.toISOString();
  return { ...config, id: parsePlantId(id), revision: 1, createdAt: timestamp, updatedAt: timestamp, archivedAt: null, plans: {}, latestCare: {} };
}
export function configurePlant(plant: Plant, revision: number, input: unknown, now: Date): Plant {
  editable(plant, revision);
  return { ...changed(plant, now), ...parsePlantConfig(input) };
}
export function changeCarePlan(plant: Plant, revision: number, kind: ScheduledCareKind, input: unknown, now: Date): Plant {
  editable(plant, revision);
  if (!SCHEDULED_CARE_KINDS.includes(kind)) return bad("该类型不支持周期计划");
  const plan = parseCarePlan(input, shenzhenDate(now));
  const plans = { ...plant.plans };
  if (plan) plans[kind] = plan; else delete plans[kind];
  return { ...changed(plant, now), plans };
}
export function archivePlant(plant: Plant, revision: number, now: Date): Plant {
  editable(plant, revision);
  return { ...changed(plant, now), archivedAt: now.toISOString() };
}
/** 相同记录 ID 只允许相同用户、相同规范化内容重放；重放不推进版本。 */
export function registerCare(plant: Plant, revision: number, actorId: string, value: unknown, now: Date, previous?: CareRecord) {
  const input = parseCareRecord(value, shenzhenDate(now));
  const actor = string(actorId, 200, true);
  if (previous) {
    if (previous.id !== input.id || previous.plantId !== plant.id || previous.actorId !== actor || previous.kind !== input.kind || previous.date !== input.date || previous.notes !== input.notes) return conflict("养护记录标识已被其他内容使用");
    return { plant, record: previous, replay: true as const };
  }
  editable(plant, revision);
  const latest = plant.latestCare[input.kind];
  const latestCare = { ...plant.latestCare, [input.kind]: latest && latest > input.date ? latest : input.date };
  const record: CareRecord = { ...input, plantId: plant.id, actorId: actor, createdAt: now.toISOString() };
  return { plant: { ...changed(plant, now), latestCare }, record, replay: false as const };
}
/** 手工基准和最后一次实际记录取较新值；未配置不制造提醒。 */
export function careDue(plant: Plant, kind: ScheduledCareKind, today: string) {
  const plan = plant.plans[kind];
  if (!plan || plant.archivedAt) return null;
  const latest = plant.latestCare[kind];
  const anchor = latest && (!plan.anchorDate || latest > plan.anchorDate) ? latest : plan.anchorDate;
  return calculateCareDue(today, anchor, plan.intervalDays);
}
