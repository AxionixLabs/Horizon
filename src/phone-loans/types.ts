export interface PhoneLoanDetails {
  userId?: string;
  borrowerId?: string;
  dueDate?: string;
  note?: string;
}

export interface PhoneDeviceDetails {
  brand: string;
  model: string;
  imei?: string;
  purpose?: string;
  osVersion?: string;
  reminderFrequency?: number;
}

export interface CreatePhoneInput extends PhoneDeviceDetails {
  initialLoan?: PhoneLoanDetails;
}

export interface UpdatePhoneInput extends PhoneDeviceDetails {
  version: number;
}

export interface BorrowPhoneInput extends PhoneLoanDetails {
  version: number;
}

export interface PhoneAssetRecord extends PhoneDeviceDetails, PhoneLoanDetails {
  id: string;
  version: number;
  status: "available" | "borrowed";
}

export interface PhoneAsset extends PhoneAssetRecord {
  overdueDays?: number;
}

export const ASSET_CATEGORIES = ["phone", "tablet", "laptop", "accessory"] as const;
export type AssetCategory = typeof ASSET_CATEGORIES[number];
export type AssetLoanType = "internal" | "external";

export interface AssetDetails {
  brand?: string;
  model?: string;
  imei?: string;
  purpose?: string;
  osVersion?: string;
}

export interface AssetLoan {
  loanType: AssetLoanType;
  userId: string;
  userName?: string;
  dueDate?: string;
  note?: string;
  borrowedAt?: string;
}

export interface AssetRecord extends AssetDetails {
  id: string;
  version: number;
  category: AssetCategory;
  createdAt: string;
  currentLoan: AssetLoan | null;
}

export type StoredAssetRecord = AssetRecord | (PhoneAssetRecord & { createdAt?: string });

export interface PhoneLoanDeviceSnapshot {
  id: string;
  brand?: string;
  model?: string;
  imei?: string;
  borrowerId?: string;
  borrowerName?: string;
  dueDate?: string;
  overdueDays?: number;
}

export interface PhoneLoanEvent {
  id: string;
  kind: "external-borrow" | "internal-transfer" | "return" | "overdue-group" | "overdue-personal";
  date: string;
  recipientIds: string[];
  devices: PhoneLoanDeviceSnapshot[];
  notification?: { title: string; markdown: string };
}

export interface PhoneLoanAction {
  kind: "create" | "import" | "edit" | "borrow" | "return";
  actorId: string;
  date: string;
  snapshot?: AssetRecord;
}
