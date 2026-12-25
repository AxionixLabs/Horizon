import { randomUUID } from "node:crypto";
import { isWorkday } from "../integrations/work-calendar.js";
import { isUniqueViolation, PhoneLoanError } from "./errors.js";
import type { PhoneLoanPageQuery, PhoneLoanRepository } from "./repository.js";
import type { PhoneLoanTemplateService } from "./template-service.js";
import type { OverdueFrequency } from "./templates.js";
import {
  ASSET_CATEGORIES, type AssetCategory, type AssetDetails, type AssetRecord, type AssetView,
  type BorrowAssetInput, type BorrowType, type CreateAssetInput, type CurrentLoan, type PhoneLoanDeviceSnapshot,
  type PhoneLoanEvent, type StoredAssetRecord, type UpdateAssetInput,
} from "./types.js";

export { PhoneLoanError } from "./errors.js";

const DAY_MS = 86_400_000;
const PAGE_SIZES = [20, 50, 100] as const;
const DEFAULT_PAGE_SIZE = 20;
const shanghaiDate = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit",
});

export interface AssetListQuery {
  category?: string | readonly string[];
  keyword?: string;
  status?: string | readonly string[];
  borrowType?: string | readonly string[];
  userId?: string | readonly string[];
  page?: number;
  pageSize?: number;
}

export interface AssetListResult {
  items: AssetView[];
  total: number;
  page: number;
  pageSize: number;
}

export interface PhoneLoanServiceOptions {
  notificationsEnabled?: boolean;
  groupChannelAvailable?: boolean;
}

/** 删除资产后同步清理序列号查重映射；PostgreSQL 外键级联会在数据库事务内完成同样的清理。 */
export interface AssetSerialCleaner {
  deleteByAssetIds(assetIds: readonly string[]): Promise<void>;
}

export function phoneLoanDate(now: Date): string {
  const parts = shanghaiDate.formatToParts(now);
  const year = parts.find(part => part.type === "year")!.value.padStart(4, "0");
  const month = parts.find(part => part.type === "month")!.value;
  const day = parts.find(part => part.type === "day")!.value;
  return `${year}-${month}-${day}`;
}

export function isPhoneLoanDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith("0000")) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function invalid(message: string): PhoneLoanError {
  return new PhoneLoanError("invalid", message);
}

function text(value: unknown, label: string, max = 200): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "string") throw invalid(`${label}格式无效`);
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  if ([...trimmed].length > max) throw invalid(`${label}不能超过 ${max} 个字符`);
  return trimmed;
}

function requireVersion(version: number): void {
  if (!Number.isSafeInteger(version) || version < 1) throw invalid("设备版本无效");
}

function category(value: unknown): AssetCategory {
  if (value === undefined || value === null) return "phone";
  if (typeof value !== "string" || !(ASSET_CATEGORIES as readonly string[]).includes(value)) {
    throw invalid("资产类别无效");
  }
  return value as AssetCategory;
}

function borrowType(value: unknown): BorrowType {
  if (value !== "internal" && value !== "external") throw invalid("借用方式无效");
  return value;
}

type AssetStatus = "available" | "borrowed" | "overdue";

function assetStatus(value: string): AssetStatus {
  if (value === "idle") return "available";
  if (value === "available" || value === "borrowed" || value === "overdue") return value;
  throw invalid("设备状态无效");
}

/** 单值、重复参数和逗号分隔都按同一字段多值处理。 */
function queryValues(value: string | readonly string[] | undefined): string[] {
  if (value === undefined) return [];
  const raw = typeof value === "string" ? [value] : value;
  return raw.flatMap(item => item.split(",")).map(item => item.trim()).filter(Boolean);
}

/** 四类资产使用同一组资料字段；全部选填，空值保留为空。 */
function assetDetails(input: CreateAssetInput | UpdateAssetInput, assetCategory: AssetCategory): AssetDetails {
  return {
    category: assetCategory,
    brand: text(input.brand, "品牌"),
    model: text(input.model, "型号"),
    imei: text(input.imei, "IMEI"),
    osVersion: text(input.osVersion, "系统版本"),
  };
}

function overdueDays(loan: CurrentLoan | null, date: string): number | undefined {
  if (!loan || loan.borrowType !== "external" || !loan.dueDate) return undefined;
  return Math.max(0, (Date.parse(date) - Date.parse(loan.dueDate)) / DAY_MS);
}

function normalizeLoan(raw: Record<string, unknown> | null): CurrentLoan | null {
  if (!raw) return null;
  const userId = typeof raw.userId === "string" && raw.userId ? raw.userId : undefined;
  if (!userId) return null;
  const rawType = raw.borrowType ?? raw.loanType;
  const type: BorrowType = rawType === "external" ? "external" : "internal";
  const dueDate = typeof raw.dueDate === "string" && raw.dueDate ? raw.dueDate : undefined;
  const note = typeof raw.note === "string" && raw.note ? raw.note : undefined;
  const borrowedAt = typeof raw.borrowedAt === "string" && raw.borrowedAt ? raw.borrowedAt : undefined;
  return { borrowType: type, userId, ...(dueDate ? { dueDate } : {}), ...(note ? { note } : {}),
    ...(borrowedAt ? { borrowedAt } : {}) };
}

/** 兼容 WIP 旧记录：status/borrowerId/loanType 一次性转成 V2.2 模型。 */
function normalize(record: StoredAssetRecord): AssetRecord {
  const value = record as LegacyAssetRecordView;
  let currentLoan: CurrentLoan | null;
  if ("currentLoan" in value) {
    currentLoan = normalizeLoan((value.currentLoan ?? null) as Record<string, unknown> | null);
  } else if (value.status === "borrowed") {
    const userId = value.borrowerId ?? value.userId;
    currentLoan = userId
      ? { borrowType: value.dueDate ? "external" : "internal", userId,
        ...(value.dueDate ? { dueDate: value.dueDate } : {}), ...(value.note ? { note: value.note } : {}) }
      : null;
  } else {
    currentLoan = null;
  }
  return {
    id: value.id,
    systemAssetId: value.systemAssetId ?? value.id,
    version: value.version,
    createdAt: value.createdAt ?? new Date(0).toISOString(),
    category: value.category ?? "phone",
    brand: value.brand, model: value.model?.trim() ? value.model : value.name, imei: value.imei,
    osVersion: value.osVersion,
    currentLoan,
  };
}

interface LegacyAssetRecordView {
  id: string;
  version: number;
  systemAssetId?: string;
  status?: "available" | "borrowed";
  category?: AssetCategory;
  brand?: string;
  model?: string;
  name?: string;
  imei?: string;
  osVersion?: string;
  currentLoan?: unknown;
  userId?: string;
  borrowerId?: string;
  dueDate?: string;
  note?: string;
  createdAt?: string;
}

function present(record: AssetRecord, date: string): AssetView {
  const loan = record.currentLoan;
  const days = overdueDays(loan, date);
  return {
    id: record.id, systemAssetId: record.systemAssetId, version: record.version,
    category: record.category, brand: record.brand, model: record.model,
    imei: record.imei, osVersion: record.osVersion,
    createdAt: record.createdAt,
    ...(loan ? { userId: loan.userId, borrowType: loan.borrowType, dueDate: loan.dueDate, note: loan.note,
      borrowedAt: loan.borrowedAt } : {}),
    ...(days === undefined ? {} : { overdueDays: days, isOverdue: days > 0 }),
  };
}

function deviceSnapshot(record: AssetRecord, days?: number): PhoneLoanDeviceSnapshot {
  const loan = record.currentLoan;
  return {
    id: record.id, systemAssetId: record.systemAssetId, category: record.category,
    brand: record.brand, model: record.model, imei: record.imei,
    userId: loan?.userId, borrowType: loan?.borrowType, note: loan?.note,
    borrowedAt: loan?.borrowedAt, dueDate: loan?.dueDate, overdueDays: days,
  };
}

function addDays(date: string, days: number): string {
  return new Date(Date.parse(date) + days * DAY_MS).toISOString().slice(0, 10);
}

function firstWorkdayAfter(dueDate: string, workday: (date: string) => boolean): string | undefined {
  for (let offset = 1; offset <= 400; offset += 1) {
    const candidate = addDays(dueDate, offset);
    if (workday(candidate)) return candidate;
  }
  return undefined;
}

function nextMondayAfter(date: string): string | undefined {
  for (let offset = 1; offset <= 7; offset += 1) {
    const candidate = addDays(date, offset);
    if (new Date(`${candidate}T00:00:00Z`).getUTCDay() === 1) return candidate;
  }
  return undefined;
}

/** 只在工作日 17:00 扫描时调用；日期口径为北京时间自然日。 */
export function matchesOverdueFrequency(dueDate: string, date: string, frequency: OverdueFrequency,
  workday: (date: string) => boolean): boolean {
  const days = (Date.parse(date) - Date.parse(dueDate)) / DAY_MS;
  if (!Number.isInteger(days) || days <= 0) return false;
  switch (frequency.mode) {
    case "off":
      return false;
    case "every_n":
      return days % frequency.n === 0;
    case "once":
      return date === firstWorkdayAfter(dueDate, workday);
    case "biweekly": {
      const first = firstWorkdayAfter(dueDate, workday);
      if (!first) return false;
      if (date === first) return true;
      // 锚点是「超期第 1 天之后的下一个周一」，不是首次顺延发送日，避免周末超期时错一周。
      const anchor = nextMondayAfter(addDays(dueDate, 1));
      if (!anchor) return false;
      if (new Date(`${date}T00:00:00Z`).getUTCDay() !== 1) return false;
      const gap = (Date.parse(date) - Date.parse(anchor)) / DAY_MS;
      return gap >= 0 && gap % 14 === 0;
    }
  }
}

function overdueEvents(records: readonly AssetRecord[], date: string, frequency: OverdueFrequency,
  workday: (date: string) => boolean, titleTemplate: string, bodyTemplate: string,
  groupEnabled: boolean): PhoneLoanEvent[] {
  const devices: PhoneLoanDeviceSnapshot[] = [];
  for (const record of records) {
    const loan = record.currentLoan;
    if (!loan || loan.borrowType !== "external" || !loan.dueDate) continue;
    if (!matchesOverdueFrequency(loan.dueDate, date, frequency, workday)) continue;
    devices.push(deviceSnapshot(record, overdueDays(loan, date)));
  }
  if (devices.length === 0 || !groupEnabled) return [];
  const recipientIds = [...new Set(devices.map(device => device.userId).filter((value): value is string => Boolean(value)))];
  return [{ id: `phone-loan-overdue-group-${date}`, kind: "overdue-group", date,
    recipientIds, devices, notification: { titleTemplate, bodyTemplate } }];
}

export class PhoneLoanService {
  constructor(private readonly repository: PhoneLoanRepository,
    private readonly templates: PhoneLoanTemplateService,
    private readonly clock: () => Date = () => new Date(),
    private readonly options: PhoneLoanServiceOptions = {},
    private readonly serialCleaner?: AssetSerialCleaner) {}

  async list(query: AssetListQuery = {}, userNames?: ReadonlyMap<string, string>): Promise<AssetListResult> {
    const date = phoneLoanDate(this.clock());
    const page = query.page ?? 1;
    if (!Number.isSafeInteger(page) || page < 1) throw invalid("页码无效");
    const pageSize = query.pageSize ?? DEFAULT_PAGE_SIZE;
    if (!(PAGE_SIZES as readonly number[]).includes(pageSize)) {
      throw invalid("每页条数只能是 20、50 或 100");
    }
    const filterCategories = new Set(queryValues(query.category).map(category));
    const filterStatuses = new Set(queryValues(query.status).map(assetStatus));
    const filterBorrowTypes = new Set(queryValues(query.borrowType).map(borrowType));
    const filterUserIds = new Set(queryValues(query.userId));
    const keyword = query.keyword?.trim().toLowerCase() || undefined;
    const keywordUserIds = keyword && userNames
      ? [...userNames.entries()]
        .filter(([, name]) => name.toLowerCase().includes(keyword))
        .map(([userId]) => userId)
      : [];

    const enrichUserName = (asset: AssetView): AssetView => {
      const userName = asset.userId ? userNames?.get(asset.userId)?.trim() || undefined : undefined;
      return userName ? { ...asset, userName } : asset;
    };

    if (this.repository.queryPage) {
      const pageResult = await this.repository.queryPage({
        date, page, pageSize,
        categories: [...filterCategories],
        statuses: [...filterStatuses],
        borrowTypes: [...filterBorrowTypes],
        userIds: [...filterUserIds],
        keyword,
        keywordUserIds,
      } satisfies PhoneLoanPageQuery);
      return {
        items: pageResult.items.map(record => enrichUserName(present(normalize(record), date))),
        total: pageResult.total,
        page,
        pageSize,
      };
    }

    const assets = (await this.repository.list()).map(record => present(normalize(record), date))
      .map(enrichUserName);
    const filtered = assets.filter(asset => {
      if (filterCategories.size && !filterCategories.has(asset.category)) return false;
      if (filterStatuses.size) {
        const matches = (filterStatuses.has("available") && !asset.userId)
          || (filterStatuses.has("borrowed") && Boolean(asset.userId))
          || (filterStatuses.has("overdue") && Boolean(asset.isOverdue));
        if (!matches) return false;
      }
      if (filterBorrowTypes.size && (!asset.borrowType || !filterBorrowTypes.has(asset.borrowType))) return false;
      if (filterUserIds.size && (!asset.userId || !filterUserIds.has(asset.userId))) return false;
      if (keyword) {
        const haystack = [asset.brand, asset.model, asset.imei, asset.systemAssetId, asset.userName]
          .filter(Boolean).join(" ").toLowerCase();
        if (!haystack.includes(keyword)) return false;
      }
      return true;
    });
    filtered.sort((left, right) => right.createdAt.localeCompare(left.createdAt) || left.id.localeCompare(right.id));
    const start = (page - 1) * pageSize;
    return { items: filtered.slice(start, start + pageSize), total: filtered.length, page, pageSize };
  }

  /** 只读视图，供设备资产接口判断状态，不改变任何数据。 */
  async find(id: string): Promise<AssetView | undefined> {
    const record = await this.repository.read(id);
    return record ? present(normalize(record), phoneLoanDate(this.clock())) : undefined;
  }

  /** 按 IMEI token 精确查询，避免关键词分页和全表内存匹配造成漏查。 */
  async findByImei(imei: string, userNames?: ReadonlyMap<string, string>): Promise<AssetView | undefined> {
    const stored = await this.repository.findByImei(imei);
    if (!stored) return undefined;
    const asset = present(normalize(stored), phoneLoanDate(this.clock()));
    const userName = asset.userId ? userNames?.get(asset.userId)?.trim() || undefined : undefined;
    return userName ? { ...asset, userName } : asset;
  }

  async create(input: CreateAssetInput, actorId: string): Promise<AssetView> {
    const date = phoneLoanDate(this.clock());
    const record: AssetRecord = {
      id: randomUUID(), systemAssetId: await this.repository.nextSystemAssetId(), version: 1,
      createdAt: this.clock().toISOString(), ...assetDetails(input, category(input.category)), currentLoan: null,
    };
    try {
      await this.repository.create(record, { kind: "create", date, actorId });
    } catch (error) {
      if (isUniqueViolation(error)) throw this.conflict();
      throw error;
    }
    return present(record, date);
  }

  async update(id: string, input: UpdateAssetInput, actorId: string): Promise<AssetView> {
    requireVersion(input.version);
    const date = phoneLoanDate(this.clock());
    const current = normalize(await this.requireAsset(id));
    if (current.version !== input.version) throw this.conflict();
    if (input.category !== undefined && input.category !== current.category) throw invalid("资产类别不可修改");
    const details = assetDetails(input, current.category);
    const fields = Object.keys(details) as (keyof AssetDetails)[];
    if (fields.every(key => current[key] === details[key])) return present(current, date);
    const updated: AssetRecord = { ...current, ...details, version: current.version + 1 };
    const saved = await this.repository.compareAndSwap(updated, current,
      { kind: "edit", date, actorId, snapshot: updated });
    if (!saved) throw this.conflict();
    return present(updated, date);
  }

  async borrow(id: string, input: BorrowAssetInput, actorId: string): Promise<AssetView> {
    requireVersion(input.version);
    const date = phoneLoanDate(this.clock());
    const current = normalize(await this.requireAsset(id));
    if (current.currentLoan || current.version !== input.version) throw this.conflict();
    const type = borrowType(input.borrowType);
    const userId = text(input.userId, "使用人");
    if (!userId) throw invalid("使用人不能为空");
    const dueDate = text(input.dueDate, "预计归还日期", 10);
    if (type === "external" && !dueDate) throw invalid("组外借用需填写预计归还日期");
    if (type === "internal" && dueDate) throw invalid("组内协调不登记预计归还日期");
    if (dueDate && !isPhoneLoanDate(dueDate)) throw invalid("预计归还日期无效");
    const note = text(input.note, "备注", 1_000);
    const loan: CurrentLoan = { borrowType: type, userId, ...(dueDate ? { dueDate } : {}),
      ...(note ? { note } : {}), borrowedAt: date };
    const borrowed: AssetRecord = { ...current, currentLoan: loan, version: current.version + 1 };
    const event = await this.borrowEvent(borrowed, date);
    const saved = await this.repository.compareAndSwap(borrowed, current,
      { kind: "borrow", date, actorId, snapshot: borrowed }, event);
    if (!saved) throw this.conflict();
    return present(borrowed, date);
  }

  async return(id: string, version: number, actorId: string): Promise<AssetView> {
    requireVersion(version);
    const date = phoneLoanDate(this.clock());
    const current = normalize(await this.requireAsset(id));
    if (await this.isRepeatedReturn(current, version)) return present(current, date);
    if (!current.currentLoan || current.version !== version) throw this.conflict();
    const returned: AssetRecord = { ...current, currentLoan: null, version: current.version + 1 };
    const saved = await this.repository.compareAndSwap(returned, current,
      { kind: "return", date, actorId, snapshot: current });
    if (saved) return present(returned, date);
    const previous = normalize(await this.requireAsset(id));
    if (await this.isRepeatedReturn(previous, version)) return present(previous, date);
    throw this.conflict();
  }

  /** 延长组外借用的预计归还日期，不改变使用人和借用备注。 */
  async extend(id: string, version: number, dueDate: string, actorId: string): Promise<AssetView> {
    requireVersion(version);
    const date = phoneLoanDate(this.clock());
    const current = normalize(await this.requireAsset(id));
    if (current.version !== version) throw this.conflict();
    const loan = current.currentLoan;
    if (!loan || loan.borrowType !== "external" || !loan.dueDate) {
      throw invalid("只有组外借用的已借出或已超期设备可以延期归还");
    }
    const nextDueDate = text(dueDate, "预计归还日期", 10);
    if (!nextDueDate || !isPhoneLoanDate(nextDueDate)) throw invalid("预计归还日期无效");
    if (nextDueDate <= loan.dueDate) throw invalid("延期日期必须晚于当前预计归还日期");
    const extended: AssetRecord = {
      ...current,
      currentLoan: { ...loan, dueDate: nextDueDate },
      version: current.version + 1,
    };
    const saved = await this.repository.compareAndSwap(extended, current,
      { kind: "extend", date, actorId, snapshot: extended });
    if (!saved) throw this.conflict();
    return present(extended, date);
  }

  async remove(ids: readonly string[]): Promise<string[]> {
    const uniqueIds = [...new Set(ids.map(id => id.trim()).filter(Boolean))];
    if (uniqueIds.length === 0) throw invalid("请选择要删除的资产");
    if (uniqueIds.length > 200) throw invalid("单次最多删除 200 条资产");
    const deletedIds = await this.repository.removeMany(uniqueIds);
    // 内存仓储没有外键级联，这里显式释放序列号；PostgreSQL 由 ON DELETE CASCADE 兜底。
    await this.serialCleaner?.deleteByAssetIds(deletedIds).catch(error => {
      // 资产删除已经完成，序列号映射由 PostgreSQL 外键级联兜底。清理失败不应让
      // 管理端把已删除的资产误报成失败，记录后由下一次维护任务处理残留映射。
      console.warn("failed to clean device serial mappings after asset deletion", {
        assetIds: deletedIds,
        reason: error instanceof Error ? error.message : String(error),
      });
    });
    return deletedIds;
  }

  async scheduleReminders(date: string, workday: (value: string) => boolean = isWorkday): Promise<number> {
    if (!isPhoneLoanDate(date)) throw invalid("超期检查日期无效");
    if (!this.options.notificationsEnabled) return 0;
    if (!workday(date)) return 0;
    const template = await this.templates.current("overdue");
    const frequency: OverdueFrequency = { mode: template.frequencyMode, n: template.frequencyN };
    const groupEnabled = this.options.groupChannelAvailable ?? true;
    const count = await this.repository.freezeReminders(date, records => overdueEvents(records.map(normalize), date,
      frequency, workday, template.title, template.body, groupEnabled));
    if (!groupEnabled && count > 0) {
      console.warn(JSON.stringify({ event: "phone-loan.overdue.group-skipped", date,
        reason: "group channel not configured" }));
    }
    return count;
  }

  pending(): Promise<PhoneLoanEvent[]> {
    return this.repository.pending();
  }

  markDispatched(id: string): Promise<void> {
    return this.repository.markDispatched(id);
  }

  private async borrowEvent(record: AssetRecord, date: string): Promise<PhoneLoanEvent | undefined> {
    if (!this.options.notificationsEnabled) return undefined;
    const template = await this.templates.current("loan");
    return {
      id: `phone-loan-${record.id}-${record.version}`,
      kind: record.currentLoan?.borrowType === "external" ? "external-borrow" : "internal-transfer",
      date, recipientIds: [record.currentLoan!.userId], devices: [deviceSnapshot(record)],
      notification: { titleTemplate: template.title, bodyTemplate: template.body },
    };
  }

  private async requireAsset(id: string): Promise<StoredAssetRecord> {
    const record = await this.repository.read(id);
    if (!record) throw new PhoneLoanError("not_found", "设备不存在");
    return record;
  }

  private conflict(): PhoneLoanError {
    return new PhoneLoanError("conflict", "设备状态已变化，请刷新后重试");
  }

  private async isRepeatedReturn(current: AssetRecord, version: number): Promise<boolean> {
    return current.currentLoan === null && (current.version === version || current.version === version + 1)
      && await this.repository.wasReturn(current.id, current.version);
  }
}
