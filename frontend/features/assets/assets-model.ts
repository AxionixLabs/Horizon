import type { AssetCategory, AssetView, BorrowMode } from "./phone-loan-api.js";

export const PAGE_SIZE = 20;

export const CATEGORY_LABELS: Record<AssetCategory, string> = {
  phone: "手机", tablet: "平板", laptop: "笔记本电脑", accessory: "其他配件",
};

export const MODE_LABELS: Record<BorrowMode, string> = {
  internal: "组内协调", external: "组外借用",
};

/** 显示名称：手机/平板/笔记本取型号，配件取名称，都为空回退系统资产 ID。 */
export function displayName(device: AssetView): string {
  return (device.category === "accessory" ? device.name : device.model) || device.systemAssetId;
}

/** 台账识别列：填写 IMEI 时显示 IMEI，否则显示系统资产 ID。 */
export function identifierOf(device: AssetView): string {
  return device.imei || device.systemAssetId;
}

export function isOverdue(device: AssetView): boolean {
  if (device.status !== "borrowed" || device.borrowType !== "external") return false;
  return device.isOverdue === true || (device.overdueDays ?? 0) > 0;
}

/** 超期天数由后端计算并返回；到期当天为 0，仅组外借用有值。 */
export function overdueDaysOf(device: AssetView): number | undefined {
  if (device.status !== "borrowed" || device.borrowType !== "external") return undefined;
  return device.overdueDays;
}

export type StatusKey = "available" | "borrowed" | "overdue";

export function statusOf(device: AssetView): { key: StatusKey; label: string } {
  if (device.status === "available") return { key: "available", label: "空闲" };
  return isOverdue(device) ? { key: "overdue", label: "已超期" } : { key: "borrowed", label: "已借出" };
}

export function dueOf(device: AssetView): { date: string; overdue?: number } | undefined {
  if (device.borrowType !== "external" || !device.dueDate) return undefined;
  const days = overdueDaysOf(device);
  return { date: device.dueDate, overdue: isOverdue(device) ? Math.max(1, days ?? 1) : undefined };
}

/** 最近保存时间显示为北京时间到分钟。 */
export function formatSavedAt(value: string | undefined): string | undefined {
  if (!value) return undefined;
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return undefined;
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false,
  }).formatToParts(date);
  const get = (type: string) => parts.find(part => part.type === type)?.value ?? "00";
  return `${get("year")}-${get("month")}-${get("day")} ${get("hour")}:${get("minute")}`;
}

/** 只有组外借用会出现超期；组内协调不设归还日期。 */
export function dueDateOf(device: AssetView): string | undefined {
  return device.borrowType === "external" ? device.dueDate : undefined;
}
