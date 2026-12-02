import type { ApiPrincipal } from "../core/http-routes.js";
import { hasPermission } from "../security/types.js";
import { MAX_YEAR, MIN_YEAR, validateRecord } from "./model.js";
import type { OvertimeRepository } from "./repository.js";
import type { OvertimeInput, OvertimeRecord, Period } from "./types.js";

export class OvertimeError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}
function fail(message: string): never { throw new OvertimeError(400, message); }
function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) fail("记录格式无效");
  return value as Record<string, unknown>;
}
export function parseInput(value: unknown): OvertimeInput {
  const input = object(value);
  if (Object.keys(input).some(key => !["date", "content", "outcome", "periods", "rest", "revision"].includes(key))) fail("请勿修改人员身份或提交未知字段");
  for (const key of ["date", "content", "outcome"] as const) if (typeof input[key] !== "string") fail("日期、加班内容和加班产物需为文本");
  if (!Number.isSafeInteger(input.revision) || Number(input.revision) < 0) fail("记录版本无效");
  if (!Number.isInteger(input.rest) || Number(input.rest) < 0 || Number(input.rest) > 1440) fail("休息时间无效");
  if (!Array.isArray(input.periods) || input.periods.length > 24) fail("加班时段无效");
  const periods = input.periods.map((item: unknown): Period => {
    const period = object(item);
    if (Object.keys(period).some(key => !["start", "end", "nextDay"].includes(key)) || typeof period.start !== "string" || typeof period.end !== "string" || typeof period.nextDay !== "boolean") fail("加班时段格式无效");
    return { start: period.start, end: period.end, nextDay: period.nextDay };
  });
  return { date: input.date as string, content: (input.content as string).trim(), outcome: (input.outcome as string).trim(), periods, rest: Number(input.rest), revision: Number(input.revision) };
}
export class OvertimeService {
  constructor(private readonly repository: OvertimeRepository) {}
  private identity(principal?: ApiPrincipal): ApiPrincipal {
    if (!principal || principal.kind !== "user") throw new OvertimeError(401, "请使用平台账号登录");
    if (!hasPermission(principal, "overtime:read")) throw new OvertimeError(403, "当前账号没有加班清单访问权限，请联系超级管理员配置权限分组");
    return principal;
  }
  private owner(principal: ApiPrincipal) { return principal.roles.some(role => role === "admin" || role === "super_admin") ? undefined : principal.id; }
  async list(principal: ApiPrincipal | undefined, year: number) {
    const user = this.identity(principal);
    if (!Number.isInteger(year) || year < MIN_YEAR || year > MAX_YEAR) fail("请选择有效年份（1900—9999 年）");
    return { records: await this.repository.list(year, this.owner(user)), scope: this.owner(user) ? "self" as const : "all" as const };
  }
  async years(principal?: ApiPrincipal) { const user = this.identity(principal); return this.repository.years(this.owner(user)); }
  async save(principal: ApiPrincipal | undefined, id: string, body: unknown): Promise<OvertimeRecord> {
    const user = this.identity(principal), input = parseInput(body);
    return this.repository.change(user.id, records => {
      const previous = records.find(record => record.id === id);
      if (input.revision > 0 && !previous) throw new OvertimeError(404, "记录不存在或无权修改");
      // A repeated identical create after a lost response returns the committed record.
      if (previous && input.revision === 0 && previous.revision === 1 && JSON.stringify({ ...input, revision: 1 }) === JSON.stringify({ date: previous.date, content: previous.content, outcome: previous.outcome, periods: previous.periods, rest: previous.rest, revision: 1 })) {
        const error = validateRecord(previous, records);
        if (error) fail(error);
        return { record: previous };
      }
      if (previous && previous.revision !== input.revision) throw new OvertimeError(409, "记录已在其他窗口更新，请重新打开后再修改；当前填写内容已保留");
      const record: OvertimeRecord = { ...input, id, personId: user.id, person: previous?.person ?? user.displayName ?? user.username ?? user.id, revision: input.revision + 1, updatedAt: new Date().toISOString() };
      const error = validateRecord(record, records);
      if (error) fail(error);
      return { record };
    });
  }
  async remove(principal: ApiPrincipal | undefined, id: string, revision: number) {
    const user = this.identity(principal);
    if (!user.roles.includes("super_admin")) throw new OvertimeError(403, "仅超级管理员可删除加班记录");
    if (!Number.isSafeInteger(revision) || revision < 1) fail("记录版本无效");
    const ownerId = await this.repository.ownerOf(id);
    if (!ownerId) throw new OvertimeError(404, "记录不存在或无权删除");
    // Use the record owner's lock so deletion and their edits remain serialized.
    await this.repository.change(ownerId, records => {
      const record = records.find(item => item.id === id);
      if (!record) throw new OvertimeError(404, "记录不存在或无权删除");
      if (record.revision !== revision) throw new OvertimeError(409, "记录已更新，请重新打开后再删除");
      return { record, remove: true };
    });
  }
}
