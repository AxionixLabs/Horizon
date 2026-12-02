import { ApiError, requestJson } from "../../shared/api.js";

/** 资产管理接口层：字段与查询参数以 V2.2 与 PM 契约裁定为准，组件不直接拼请求体。 */
export const PHONE_LOANS_PATH = "/api/v1/management/phone-loans";
export const NOTIFICATION_TEMPLATES_PATH = "/api/v1/management/asset-notification-templates";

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
  model?: string;
  /** 配件名称，仅 accessory 使用。 */
  name?: string;
  imei?: string;
  osVersion?: string;
  /** 内测用途，仅手机使用。 */
  internalUse?: string;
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
}

export interface AssetDraft {
  category: AssetCategory;
  brand?: string;
  model?: string;
  name?: string;
  imei?: string;
  osVersion?: string;
  internalUse?: string;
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
    model: readText(record.model),
    name: readText(record.name),
    imei: readText(record.imei),
    osVersion: readText(record.osVersion),
    internalUse: readText(record.internalUse),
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
  };
}

export async function loadInventory(query: InventoryQuery, signal?: AbortSignal): Promise<InventoryView> {
  const params = new URLSearchParams({ page: String(query.page), pageSize: String(query.pageSize) });
  if (query.keyword.trim()) params.set("keyword", query.keyword.trim());
  for (const value of query.categories) params.append("category", value);
  for (const value of query.statuses) params.append("status", value);
  for (const value of query.borrowTypes) params.append("borrowType", value);
  for (const value of query.userIds) params.append("userId", value);
  return readInventory(await requestJson<unknown>(`${PHONE_LOANS_PATH}?${params.toString()}`, { signal }));
}

/** 只提交当前类别有效的字段，空值不发送。 */
function assetPayload(draft: AssetDraft): Record<string, unknown> {
  const payload: Record<string, unknown> = { category: draft.category };
  if (draft.category === "accessory") {
    payload.name = draft.name;
    payload.brand = draft.brand;
  } else {
    payload.brand = draft.brand;
    payload.model = draft.model;
  }
  if (draft.category === "phone" || draft.category === "tablet") payload.imei = draft.imei;
  if (draft.category !== "accessory") payload.osVersion = draft.osVersion;
  if (draft.category === "phone") payload.internalUse = draft.internalUse;
  return payload;
}

export async function createAsset(draft: AssetDraft): Promise<void> {
  await requestJson(PHONE_LOANS_PATH, { method: "POST", body: JSON.stringify(assetPayload(draft)) });
}

export async function updateAsset(id: string, draft: AssetDraft, version: number): Promise<void> {
  await requestJson(`${PHONE_LOANS_PATH}/${encodeURIComponent(id)}`, {
    method: "PATCH", body: JSON.stringify({ ...assetPayload(draft), version }),
  });
}

export async function borrowAsset(id: string, version: number, draft: BorrowDraft): Promise<void> {
  await requestJson(`${PHONE_LOANS_PATH}/${encodeURIComponent(id)}/borrow`, {
    method: "POST",
    body: JSON.stringify({
      version, borrowType: draft.mode, userId: draft.userId,
      dueDate: draft.mode === "external" ? draft.dueDate : undefined,
      note: draft.note,
    }),
  });
}

export async function returnAsset(id: string, version: number): Promise<void> {
  await requestJson(`${PHONE_LOANS_PATH}/${encodeURIComponent(id)}/return`, {
    method: "POST", body: JSON.stringify({ version }),
  });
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
      body: "已于 {{登记日期}} 登记借出 {{品牌}} {{型号}}，预计归还日期：{{预计归还日期}}。",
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
  loan: ["{{品牌}}", "{{型号}}", "{{登记日期}}", "{{预计归还日期}}"],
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
