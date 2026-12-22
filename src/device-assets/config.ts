export interface DeviceAssetClientConfig {
  /** 允许调用设备资产接口的账号，已去重并转小写。 */
  accounts: readonly string[];
}

/** 兼容旧部署的可选初始白名单；正式名单由资产管理的接口白名单维护，不控制模块是否注册。 */
export function loadDeviceAssetClientConfig(env: NodeJS.ProcessEnv = process.env): DeviceAssetClientConfig | undefined {
  const raw = env.DEVICE_ASSET_CLIENT_ACCOUNTS?.trim();
  if (!raw) return undefined;
  const accounts = [...new Set(raw.split(",").map(value => value.trim().toLowerCase()).filter(Boolean))];
  return accounts.length ? { accounts } : undefined;
}
