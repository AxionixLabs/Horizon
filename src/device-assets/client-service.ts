import type { DeviceAssetClientSettingsRepository, DeviceAssetClientSettingRow } from "./client-repository.js";

export interface DeviceAssetClientSnapshot {
  accounts: string[];
  /** 禅道 account -> 中文名；仅用于展示和搜索，授权匹配只看 accounts。 */
  realnames: Record<string, string>;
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
const MAX_REALNAME_LENGTH = 100;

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
  return { accounts: [...row.accounts], realnames: { ...row.realnames }, revision: row.revision, updatedAt: row.updatedAt,
    ...(row.updatedBy ? { updatedBy: row.updatedBy } : {}) };
}

function normalizeRealnames(value: unknown, accounts: readonly string[]): Record<string, string> {
  if (value === undefined || value === null) return {};
  if (typeof value !== "object" || Array.isArray(value)) {
    throw new DeviceAssetClientSettingsError("禅道中文名列表格式无效");
  }
  const allowed = new Set(accounts);
  const names = new Map<string, string>();
  for (const [rawAccount, rawName] of Object.entries(value as Record<string, unknown>)) {
    const account = rawAccount.trim().toLowerCase();
    if (!allowed.has(account)) continue;
    if (typeof rawName !== "string") throw new DeviceAssetClientSettingsError("禅道中文名必须是文本");
    const name = rawName.trim();
    if (!name) continue;
    if ([...name].length > MAX_REALNAME_LENGTH) {
      throw new DeviceAssetClientSettingsError(`单个禅道中文名不能超过 ${MAX_REALNAME_LENGTH} 个字符`);
    }
    if (/[\u0000-\u001f\u007f]/.test(name)) throw new DeviceAssetClientSettingsError("禅道中文名不能包含控制字符");
    names.set(account, name);
  }
  const normalized: Record<string, string> = {};
  for (const account of accounts) {
    const name = names.get(account);
    if (name) normalized[account] = name;
  }
  return normalized;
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
    return row ? snapshot(row) : { accounts: [...this.legacyAccounts], realnames: {}, revision: 0 };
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
    const realnames = normalizeRealnames(value.realnames, accounts);
    const saved = await this.repository.save(value.revision, accounts, realnames, updatedBy.trim() || "unknown");
    if (!saved) throw new DeviceAssetClientSettingsError("白名单已被其他人修改，请刷新后重新编辑", 409);
    return snapshot(saved);
  }
}
