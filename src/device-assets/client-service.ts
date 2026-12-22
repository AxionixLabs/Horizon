import type { DeviceAssetClientSettingsRepository, DeviceAssetClientSettingRow } from "./client-repository.js";

export interface DeviceAssetClientSnapshot {
  accounts: string[];
  revision: number;
  updatedAt?: string;
  updatedBy?: string;
}

export class DeviceAssetClientSettingsError extends Error {
  constructor(message: string, readonly status: 400 | 409 = 400) {
    super(message);
    this.name = "DeviceAssetClientSettingsError";
  }
}

const MAX_ACCOUNTS = 100;
const MAX_ACCOUNT_LENGTH = 64;

function normalizeAccounts(value: unknown): string[] {
  if (!Array.isArray(value)) throw new DeviceAssetClientSettingsError("客户端账号列表格式无效");
  const accounts = new Set<string>();
  for (const item of value) {
    if (typeof item !== "string") throw new DeviceAssetClientSettingsError("客户端账号必须是文本");
    const account = item.trim().toLowerCase();
    if (!account) continue;
    if ([...account].length > MAX_ACCOUNT_LENGTH) {
      throw new DeviceAssetClientSettingsError(`单个客户端账号不能超过 ${MAX_ACCOUNT_LENGTH} 个字符`);
    }
    if (/[\u0000-\u001f\u007f,]/.test(account)) {
      throw new DeviceAssetClientSettingsError("客户端账号不能包含逗号或控制字符");
    }
    accounts.add(account);
  }
  if (accounts.size > MAX_ACCOUNTS) throw new DeviceAssetClientSettingsError(`客户端账号最多 ${MAX_ACCOUNTS} 个`);
  return [...accounts].sort();
}

function snapshot(row: DeviceAssetClientSettingRow): DeviceAssetClientSnapshot {
  return { accounts: [...row.accounts], revision: row.revision, updatedAt: row.updatedAt,
    ...(row.updatedBy ? { updatedBy: row.updatedBy } : {}) };
}

/**
 * 设备资产接口的客户端账号白名单。
 * 正式名单保存在数据库；仅在数据库还没有配置时，兼容使用旧环境变量作为初始值。
 */
export class DeviceAssetClientService {
  private readonly legacyAccounts: readonly string[];

  constructor(private readonly repository: DeviceAssetClientSettingsRepository, legacyAccounts: readonly string[] = []) {
    this.legacyAccounts = [...new Set(legacyAccounts.map(value => value.trim().toLowerCase()).filter(Boolean))].sort();
  }

  async read(): Promise<DeviceAssetClientSnapshot> {
    const row = await this.repository.read();
    return row ? snapshot(row) : { accounts: [...this.legacyAccounts], revision: 0 };
  }

  async isAllowed(account: string): Promise<boolean> {
    const normalized = account.trim().toLowerCase();
    return normalized ? (await this.read()).accounts.includes(normalized) : false;
  }

  async update(input: unknown, updatedBy: string): Promise<DeviceAssetClientSnapshot> {
    if (!input || typeof input !== "object" || Array.isArray(input)) {
      throw new DeviceAssetClientSettingsError("请求内容必须是 JSON 对象");
    }
    const value = input as Record<string, unknown>;
    if (typeof value.revision !== "number" || !Number.isSafeInteger(value.revision) || value.revision < 0) {
      throw new DeviceAssetClientSettingsError("白名单版本无效，请刷新后重试");
    }
    const accounts = normalizeAccounts(value.accounts);
    const saved = await this.repository.save(value.revision, accounts, updatedBy.trim() || "unknown");
    if (!saved) throw new DeviceAssetClientSettingsError("白名单已被其他人修改，请刷新后重新编辑", 409);
    return snapshot(saved);
  }
}
