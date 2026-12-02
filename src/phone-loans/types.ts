export const ASSET_CATEGORIES = ["phone", "tablet", "laptop", "accessory"] as const;
export type AssetCategory = typeof ASSET_CATEGORIES[number];
export type BorrowType = "internal" | "external";

export interface AssetDetails {
  category: AssetCategory;
  brand?: string;
  /** 型号：手机、平板、笔记本电脑。 */
  model?: string;
  /** 配件名称：仅其他配件使用。 */
  name?: string;
  imei?: string;
  osVersion?: string;
  /** 内测用途：仅手机使用。 */
  internalUse?: string;
}

export interface CurrentLoan {
  borrowType: BorrowType;
  userId: string;
  /** 仅组外借用有预计归还日期。 */
  dueDate?: string;
  note?: string;
  /** 本次借出的北京时间自然日。 */
  borrowedAt?: string;
}

export interface AssetRecord extends AssetDetails {
  /** 内部主键，不对外展示。 */
  id: string;
  /** 可读唯一编号，例如 AST-000123。 */
  systemAssetId: string;
  version: number;
  /** ISO 时间戳，列表按它倒序。 */
  createdAt: string;
  currentLoan: CurrentLoan | null;
}

/** 折叠迁移 16 之前写入的 WIP 记录，读取时统一转换。 */
export interface LegacyAssetRecord {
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
  internalUse?: string;
  purpose?: string;
  currentLoan?: CurrentLoan | null;
  userId?: string;
  borrowerId?: string;
  dueDate?: string;
  note?: string;
  reminderFrequency?: number;
  createdAt?: string;
}

export type StoredAssetRecord = AssetRecord | LegacyAssetRecord;

export interface CreateAssetInput {
  category?: AssetCategory;
  brand?: string;
  model?: string;
  name?: string;
  imei?: string;
  osVersion?: string;
  internalUse?: string;
}

export interface UpdateAssetInput extends CreateAssetInput {
  version: number;
}

export interface BorrowAssetInput {
  version: number;
  borrowType: BorrowType;
  userId: string;
  /** 仅组外借用可填，且必填。 */
  dueDate?: string;
  note?: string;
}

/** 台账/详情使用的扁平视图；借用字段直接展开。 */
export interface AssetView extends AssetDetails {
  id: string;
  systemAssetId: string;
  version: number;
  createdAt: string;
  userId?: string;
  userName?: string;
  borrowType?: BorrowType;
  dueDate?: string;
  note?: string;
  borrowedAt?: string;
  /** 组外借用：0 表示到期当天或未到期；组内/空闲不返回。 */
  overdueDays?: number;
  isOverdue?: boolean;
}

/** 兼容旧前端类型名，实际为扁平资产视图。 */
export type PhoneAsset = AssetView;

export interface PhoneLoanDeviceSnapshot {
  id: string;
  systemAssetId: string;
  category: AssetCategory;
  brand?: string;
  model?: string;
  name?: string;
  imei?: string;
  userId?: string;
  userName?: string;
  dueDate?: string;
  overdueDays?: number;
}

export interface PhoneLoanNotificationSnapshot {
  titleTemplate: string;
  bodyTemplate: string;
}

export interface PhoneLoanEvent {
  id: string;
  kind: "external-borrow" | "internal-transfer" | "overdue-group" | "overdue-personal";
  /** 北京时间自然日。 */
  date: string;
  recipientIds: string[];
  devices: PhoneLoanDeviceSnapshot[];
  /** 生成事件时冻结的模板，已入队消息不随模板修改变化。 */
  notification?: PhoneLoanNotificationSnapshot;
}

export interface PhoneLoanAction {
  kind: "create" | "import" | "edit" | "borrow" | "return";
  actorId: string;
  date: string;
  snapshot?: AssetRecord;
}
