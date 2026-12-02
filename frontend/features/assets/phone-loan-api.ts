import type { PhoneAsset } from "../../../src/phone-loans/types.js";

export const PHONE_LOANS_PATH = "/api/v1/management/phone-loans";

export interface PhoneDeviceView extends PhoneAsset {
  userName?: string;
  borrowerName?: string;
}

export interface PhoneInventory {
  devices: PhoneDeviceView[];
  canManage: boolean;
}
