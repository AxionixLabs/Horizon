import { ApiError, requestJson } from "../../shared/api.js";
import { strToU8, zipSync } from "fflate";
import type { TestPersonnel } from "../../../src/release-testing/types.js";

/** 资产管理接口层：字段与查询参数以 V2.2 与 PM 契约裁定为准，组件不直接拼请求体。 */
export const PHONE_LOANS_PATH = "/api/v1/management/phone-loans";
export const NOTIFICATION_TEMPLATES_PATH = "/api/v1/management/asset-notification-templates";
export const DEVICE_ASSET_CLIENTS_PATH = "/api/v1/management/device-asset-clients";

export type AssetCategory = "phone" | "tablet" | "laptop" | "accessory";
export type BorrowMode = "internal" | "external";
export type DeviceStatus = "available" | "borrowed";
export type AssetStatus = "available" | "borrowed" | "overdue";
export type ReminderFrequencyMode = "off" | "every_n" | "once" | "biweekly";
export type TemplateKey = "loan" | "overdue";

export const ASSET_CATEGORY_OPTIONS: ReadonlyArray<{ value: AssetCategory; label: string }> = [
  { value: "phone", label: "手机" },
  { value: "tablet", label: "平板" },
  { value: "laptop", label: "笔记本电脑" },
  { value: "accessory", label: "其他配件" },
];

const CATEGORY_ALIASES: Record<string, AssetCategory> = {
  phone: "phone", 手机: "phone",
  tablet: "tablet", 平板: "tablet",
  laptop: "laptop", notebook: "laptop", 笔记本电脑: "laptop",
  accessory: "accessory", accessories: "accessory", 其他配件: "accessory",
};

export interface AssetView {
  id: string;
  version: number;
  status: DeviceStatus;
  category: AssetCategory;
  /** 系统资产 ID：后端生成的只读可读标识，前端不拼格式。 */
  systemAssetId: string;
  brand?: string;
  /** 型号：四类资产共用。 */
  model?: string;
  imei?: string;
  osVersion?: string;
  borrowType?: BorrowMode;
  userId?: string;
  userName?: string;
  dueDate?: string;
  note?: string;
  overdueDays?: number;
  isOverdue?: boolean;
  createdAt?: string;
}

export interface InventoryQuery {
  page: number;
  pageSize: number;
  /** 多选筛选：同一字段内 OR，字段之间 AND；空数组表示全部。 */
  categories: AssetCategory[];
  keyword: string;
  statuses: AssetStatus[];
  borrowTypes: BorrowMode[];
  userIds: string[];
}

export const inventoryQuery = (query: Partial<InventoryQuery> = {}): InventoryQuery => ({
  page: query.page ?? 1, pageSize: query.pageSize ?? 20,
  categories: query.categories ?? [], keyword: query.keyword ?? "",
  statuses: query.statuses ?? [], borrowTypes: query.borrowTypes ?? [], userIds: query.userIds ?? [],
});

export interface InventoryView {
  devices: AssetView[];
  total: number;
  page: number;
  pageSize: number;
  canManage: boolean;
  /** Borrow, return, and export capabilities are returned by the server. */
  canBorrow: boolean;
  canReturn: boolean;
  canExport: boolean;
  /** Asset-only personnel directory returned with the inventory response. */
  personnel?: TestPersonnel[];
}

export interface DeviceAssetClientSettings {
  accounts: string[];
  realnames: Record<string, string>;
  revision: number;
  updatedAt?: string;
  updatedBy?: string;
}

export interface ZentaoUserChoice {
  account: string;
  realname: string;
}

export interface AssetDraft {
  category: AssetCategory;
  brand?: string;
  model?: string;
  imei?: string;
  osVersion?: string;
}

export interface BorrowDraft {
  mode: BorrowMode;
  userId: string;
  dueDate?: string;
  note?: string;
}

function readText(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function readNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function readCategory(value: unknown): AssetCategory {
  const text = readText(value);
  return (text && CATEGORY_ALIASES[text]) || "phone";
}

export function readAsset(raw: unknown): AssetView | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const record = raw as Record<string, unknown>;
  const id = readText(record.id);
  if (!id) return undefined;
  const dueDate = readText(record.dueDate);
  const borrowType = record.borrowType === "external" || record.borrowType === "internal"
    ? record.borrowType as BorrowMode : undefined;
  // 后端扁平视图不返回 status：有借用记录（borrowType/userId）即为已借出，兼容旧 WIP 的 status 字段。
  const borrowed = record.status === "borrowed" || borrowType !== undefined
    || readText(record.userId) !== undefined || readText(record.borrowerId) !== undefined;
  const status: DeviceStatus = borrowed ? "borrowed" : "available";
  return {
    id,
    version: readNumber(record.version) ?? 1,
    status,
    category: readCategory(record.category),
    systemAssetId: readText(record.systemAssetId) ?? id,
    brand: readText(record.brand),
    // 兼容旧接口/旧记录的其他配件 name；新数据统一使用 model。
    model: readText(record.model) ?? readText(record.name),
    imei: readText(record.imei),
    osVersion: readText(record.osVersion),
    borrowType: status === "borrowed" ? borrowType ?? (dueDate ? "external" : "internal") : undefined,
    userId: readText(record.userId),
    userName: readText(record.userName),
    dueDate,
    note: readText(record.note),
    overdueDays: readNumber(record.overdueDays),
    isOverdue: record.isOverdue === true || undefined,
    createdAt: readText(record.createdAt),
  };
}

function readInventory(payload: unknown): InventoryView {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) throw new Error("台账数据格式异常，请刷新重试");
  const record = payload as Record<string, unknown>;
  if (!Array.isArray(record.devices)) throw new Error("台账数据格式异常，请刷新重试");
  return {
    devices: record.devices.flatMap(item => { const device = readAsset(item); return device ? [device] : []; }),
    total: readNumber(record.total) ?? record.devices.length,
    page: readNumber(record.page) ?? 1,
    pageSize: readNumber(record.pageSize) ?? 20,
    canManage: record.canManage === true,
    canBorrow: record.canBorrow === true,
    canReturn: record.canReturn === true,
    canExport: record.canExport === true,
    personnel: Array.isArray(record.personnel) ? record.personnel.filter(value => {
      if (!value || typeof value !== "object" || Array.isArray(value)) return false;
      const person = value as Record<string, unknown>;
      return typeof person.id === "string" && typeof person.name === "string"
        && typeof person.userId === "string" && typeof person.enabled === "boolean";
    }) as TestPersonnel[] : undefined,
  };
}

export async function loadInventory(query: InventoryQuery, signal?: AbortSignal, exporting = false): Promise<InventoryView> {
  const params = new URLSearchParams({ page: String(query.page), pageSize: String(query.pageSize) });
  if (query.keyword.trim()) params.set("keyword", query.keyword.trim());
  for (const value of query.categories) params.append("category", value);
  for (const value of query.statuses) params.append("status", value);
  for (const value of query.borrowTypes) params.append("borrowType", value);
  for (const value of query.userIds) params.append("userId", value);
  if (exporting) params.set("export", "1");
  return readInventory(await requestJson<unknown>(`${PHONE_LOANS_PATH}?${params.toString()}`, { signal }));
}

export async function loadAllInventory(query: InventoryQuery, signal?: AbortSignal): Promise<AssetView[]> {
  const first = await loadInventory({ ...query, page: 1 }, signal, true);
  const pages = Math.max(1, Math.ceil(first.total / first.pageSize));
  const all = [...first.devices];
  for (let page = 2; page <= pages; page += 1) {
    const next = await loadInventory({ ...query, page }, signal, true);
    all.push(...next.devices);
  }
  return all;
}

/** 四类资产共用同一组资料字段，空值不发送。 */
function assetPayload(draft: AssetDraft): Record<string, unknown> {
  return {
    category: draft.category,
    brand: draft.brand,
    model: draft.model,
    imei: draft.imei,
    osVersion: draft.osVersion,
  };
}

export async function createAsset(draft: AssetDraft): Promise<void> {
  await requestJson(PHONE_LOANS_PATH, { method: "POST", body: JSON.stringify(assetPayload(draft)) });
}

export async function updateAsset(id: string, draft: AssetDraft, version: number): Promise<AssetView | undefined> {
  return readAsset(await requestJson(`${PHONE_LOANS_PATH}/${encodeURIComponent(id)}`, {
    method: "PATCH", body: JSON.stringify({ ...assetPayload(draft), version }),
  }));
}

export async function borrowAsset(id: string, version: number, draft: BorrowDraft): Promise<AssetView | undefined> {
  return readAsset(await requestJson(`${PHONE_LOANS_PATH}/${encodeURIComponent(id)}/borrow`, {
    method: "POST",
    body: JSON.stringify({
      version, borrowType: draft.mode, userId: draft.userId,
      dueDate: draft.mode === "external" ? draft.dueDate : undefined,
      note: draft.note,
    }),
  }));
}

export async function returnAsset(id: string, version: number): Promise<AssetView | undefined> {
  return readAsset(await requestJson(`${PHONE_LOANS_PATH}/${encodeURIComponent(id)}/return`, {
    method: "POST", body: JSON.stringify({ version }),
  }));
}

export async function extendAsset(id: string, version: number, dueDate: string): Promise<AssetView | undefined> {
  return readAsset(await requestJson(`${PHONE_LOANS_PATH}/${encodeURIComponent(id)}/extend`, {
    method: "POST", body: JSON.stringify({ version, dueDate }),
  }));
}

export async function deleteAssets(ids: readonly string[]): Promise<string[]> {
  const response = await requestJson<{ deletedIds: string[] }>(PHONE_LOANS_PATH, {
    method: "DELETE", body: JSON.stringify({ ids }),
  });
  return response.deletedIds;
}

export interface AssetExportField {
  key: string;
  label: string;
  value: (asset: AssetView) => string;
}

export const ASSET_EXPORT_FIELDS: readonly AssetExportField[] = [
  { key: "systemAssetId", label: "系统资产 ID", value: asset => asset.systemAssetId },
  { key: "category", label: "资产类别", value: asset => ({ phone: "手机", tablet: "平板", laptop: "笔记本电脑", accessory: "其他配件" }[asset.category]) },
  { key: "brand", label: "品牌", value: asset => asset.brand ?? "" },
  { key: "model", label: "型号", value: asset => asset.model ?? "" },
  { key: "imei", label: "IMEI", value: asset => asset.imei ?? "" },
  { key: "osVersion", label: "系统版本", value: asset => asset.osVersion ?? "" },
  { key: "status", label: "设备状态", value: asset => asset.status === "available" ? "空闲" : asset.isOverdue ? "已超期" : "已借出" },
  { key: "borrowType", label: "借用方式", value: asset => asset.borrowType ? ({ internal: "组内协调", external: "组外借用" }[asset.borrowType]) : "" },
  { key: "user", label: "使用人", value: asset => asset.userName ?? asset.userId ?? "" },
  { key: "dueDate", label: "预计归还", value: asset => asset.dueDate ?? "" },
  { key: "note", label: "备注", value: asset => asset.note ?? "" },
];

function xml(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;").replaceAll("'", "&apos;");
}

/** 0-based 列序号转 Excel 列名，支持 Z 之后的 AA、AB 等多字母列。 */
export function excelColumnLetter(columnIndex: number): string {
  let number = columnIndex + 1;
  let result = "";
  while (number > 0) {
    const remainder = (number - 1) % 26;
    result = String.fromCharCode(65 + remainder) + result;
    number = Math.floor((number - 1) / 26);
  }
  return result;
}

export function downloadInventoryXlsx(assets: readonly AssetView[], fields: readonly AssetExportField[]): void {
  const headers = fields.map(field => field.label);
  const rows = [headers, ...assets.map(asset => fields.map(field => field.value(asset)))];
  const cells = rows.map((row, rowIndex) => `<row r="${rowIndex + 1}">${row.map((value, columnIndex) => {
    const ref = `${excelColumnLetter(columnIndex)}${rowIndex + 1}`;
    return `<c r="${ref}" t="inlineStr"><is><t>${xml(value)}</t></is></c>`;
  }).join("")}</row>`).join("");
  const sheet = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${cells}</sheetData></worksheet>`;
  const workbook = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="资产列表" sheetId="1" r:id="rId1"/></sheets></workbook>`;
  const types = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>`;
  const rels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`;
  const workbookRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`;
  const bytes = zipSync({
    "[Content_Types].xml": strToU8(types),
    "_rels/.rels": strToU8(rels),
    "xl/workbook.xml": strToU8(workbook),
    "xl/_rels/workbook.xml.rels": strToU8(workbookRels),
    "xl/worksheets/sheet1.xml": strToU8(sheet),
  });
  const url = URL.createObjectURL(new Blob([bytes], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = `Horizon-资产列表-${new Date().toISOString().slice(0, 10)}.xlsx`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

export interface TemplateContent {
  key: TemplateKey;
  title: string;
  body: string;
  updatedAt?: string;
}

export interface NotificationSettings {
  templates: Record<TemplateKey, TemplateContent>;
  frequency: { mode: ReminderFrequencyMode; n: number };
  channel: { groupReady: boolean };
  canManage: boolean;
}

export const DEFAULT_NOTIFICATION_SETTINGS: NotificationSettings = {
  templates: {
    loan: {
      key: "loan",
      title: "设备借出 · {{品牌}} {{型号}}",
      body: "已于 {{登记日期}} 登记借出 {{品牌}} {{型号}}，使用人：{{使用人}}，预计归还日期：{{预计归还日期}}。",
    },
    overdue: {
      key: "overdue",
      title: "超期提醒 · {{提醒日期}}",
      body: "截至 {{提醒日期}}，以下设备已超期，请尽快归还：\n{{超期设备清单}}",
    },
  },
  frequency: { mode: "off", n: 3 },
  channel: { groupReady: false },
  canManage: true,
};

export const TEMPLATE_VARIABLES: Record<TemplateKey, ReadonlyArray<string>> = {
  loan: ["{{品牌}}", "{{型号}}", "{{使用人}}", "{{登记日期}}", "{{预计归还日期}}"],
  overdue: ["{{提醒日期}}", "{{超期设备清单}}"],
};

export const TEMPLATE_REQUIRED_VARIABLES: Record<TemplateKey, ReadonlyArray<string>> = {
  loan: ["{{品牌}}", "{{型号}}", "{{登记日期}}", "{{预计归还日期}}"],
  overdue: ["{{提醒日期}}", "{{超期设备清单}}"],
};

export const LIST_VARIABLES: ReadonlyArray<string> = ["{{超期设备清单}}"];
export const TITLE_MAX_LENGTH = 60;
export const BODY_MAX_LENGTH = 2000;

export const FREQUENCY_LABELS: Record<ReminderFrequencyMode, string> = {
  off: "关闭",
  every_n: "每 N 天",
  once: "超期当天一次",
  biweekly: "超期当天 + 隔周周一",
};

export const FREQUENCY_OPTIONS: ReadonlyArray<{ value: ReminderFrequencyMode; label: string }> = [
  { value: "off", label: FREQUENCY_LABELS.off },
  { value: "every_n", label: FREQUENCY_LABELS.every_n },
  { value: "once", label: FREQUENCY_LABELS.once },
  { value: "biweekly", label: FREQUENCY_LABELS.biweekly },
];

function readTemplate(value: unknown, key: TemplateKey): TemplateContent | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const record = value as Record<string, unknown>;
  if (typeof record.title !== "string" || typeof record.body !== "string") return undefined;
  return { key, title: record.title, body: record.body, updatedAt: readText(record.updatedAt) };
}

function readSettings(payload: unknown): NotificationSettings | undefined {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return undefined;
  const record = payload as Record<string, unknown>;
  const list = Array.isArray(record.templates) ? record.templates : [];
  const loan = list.flatMap(item => {
    if (!item || typeof item !== "object") return [];
    const value = item as Record<string, unknown>;
    const template = readTemplate(value, value.key === "overdue" ? "overdue" : "loan");
    return template ? [template] : [];
  });
  const borrowTemplate = loan.find(template => template.key === "loan");
  const overdueTemplate = loan.find(template => template.key === "overdue");
  if (!borrowTemplate || !overdueTemplate) return undefined;
  const frequency = record.frequency && typeof record.frequency === "object" && !Array.isArray(record.frequency)
    ? record.frequency as Record<string, unknown> : {};
  const mode = frequency.mode === "off" || frequency.mode === "once" || frequency.mode === "biweekly" ? frequency.mode : "every_n";
  const n = readNumber(frequency.n);
  const channel = record.channel && typeof record.channel === "object" && !Array.isArray(record.channel)
    ? record.channel as Record<string, unknown> : {};
  return {
    templates: { loan: borrowTemplate, overdue: overdueTemplate },
    frequency: { mode, n: n && n >= 1 && n <= 30 ? Math.round(n) : 3 },
    channel: { groupReady: channel.groupReady === true },
    canManage: record.canManage !== false,
  };
}

export interface NotificationSettingsState {
  settings: NotificationSettings;
  /** false 表示通知模板接口尚未就绪，页面展示 PM 提供的默认文案。 */
  fromServer: boolean;
}

export async function loadNotificationSettings(signal?: AbortSignal): Promise<NotificationSettingsState> {
  try {
    const payload = await requestJson<unknown>(NOTIFICATION_TEMPLATES_PATH, { signal });
    const settings = readSettings(payload);
    return settings ? { settings, fromServer: true } : { settings: DEFAULT_NOTIFICATION_SETTINGS, fromServer: false };
  } catch (error) {
    if (error instanceof ApiError && (error.status === 404 || error.status === undefined) && !signal?.aborted) {
      return { settings: DEFAULT_NOTIFICATION_SETTINGS, fromServer: false };
    }
    throw error;
  }
}

export async function saveNotificationTemplate(key: TemplateKey, content: { title: string; body: string },
  frequency?: { mode: ReminderFrequencyMode; n: number }): Promise<NotificationSettings> {
  const payload = await requestJson<unknown>(`${NOTIFICATION_TEMPLATES_PATH}/${key}`, {
    method: "PUT",
    body: JSON.stringify({ title: content.title, body: content.body, ...(frequency ? { frequency } : {}) }),
  });
  const settings = readSettings(payload);
  if (!settings) throw new Error("模板保存结果格式异常，请刷新核对");
  return settings;
}

/** 必含变量校验；返回缺失变量列表。 */
export function missingVariables(key: TemplateKey, body: string): string[] {
  return TEMPLATE_REQUIRED_VARIABLES[key].filter(variable => !body.includes(variable));
}

/** 标题只允许单值变量；返回命中的设备清单类变量。 */
export function titleListVariables(title: string): string[] {
  return LIST_VARIABLES.filter(variable => title.includes(variable));
}

function readDeviceAssetClientSettings(value: unknown): DeviceAssetClientSettings | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const record = value as Record<string, unknown>;
  if (!Array.isArray(record.accounts) || record.accounts.some(account => typeof account !== "string")) return undefined;
  if (typeof record.revision !== "number" || !Number.isSafeInteger(record.revision) || record.revision < 0) return undefined;
  const rawNames = record.realnames;
  if (rawNames !== undefined && (!rawNames || typeof rawNames !== "object" || Array.isArray(rawNames)
    || Object.values(rawNames).some(name => typeof name !== "string"))) return undefined;
  const realnames = Object.fromEntries(Object.entries((rawNames ?? {}) as Record<string, string>)
    .map(([account, name]) => [account, name]));
  return { accounts: record.accounts as string[], realnames, revision: record.revision,
    ...(typeof record.updatedAt === "string" ? { updatedAt: record.updatedAt } : {}),
    ...(typeof record.updatedBy === "string" ? { updatedBy: record.updatedBy } : {}) };
}

export async function loadDeviceAssetClients(signal?: AbortSignal): Promise<DeviceAssetClientSettings> {
  const payload = await requestJson<unknown>(DEVICE_ASSET_CLIENTS_PATH, { signal });
  const settings = readDeviceAssetClientSettings(payload);
  if (!settings) throw new Error("接口白名单结果格式异常，请刷新核对");
  return settings;
}

export async function saveDeviceAssetClients(accounts: readonly string[], realnames: Readonly<Record<string, string>>,
  revision: number): Promise<DeviceAssetClientSettings> {
  const payload = await requestJson<unknown>(DEVICE_ASSET_CLIENTS_PATH, {
    method: "PUT", body: JSON.stringify({ accounts, realnames, revision }),
  });
  const settings = readDeviceAssetClientSettings(payload);
  if (!settings) throw new Error("接口白名单保存结果格式异常，请刷新核对");
  return settings;
}

export async function loadZentaoUserChoices(signal?: AbortSignal): Promise<ZentaoUserChoice[]> {
  const payload = await requestJson<unknown>(`${DEVICE_ASSET_CLIENTS_PATH}/zentao-users`, { signal });
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) throw new Error("禅道用户列表格式异常");
  const users = (payload as { users?: unknown }).users;
  if (!Array.isArray(users) || users.some(user => !user || typeof user !== "object" || Array.isArray(user)
    || typeof (user as Record<string, unknown>).account !== "string"
    || typeof (user as Record<string, unknown>).realname !== "string")) {
    throw new Error("禅道用户列表格式异常");
  }
  return users as ZentaoUserChoice[];
}
