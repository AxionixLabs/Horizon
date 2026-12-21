export interface DeviceAssetClientConfig {
  /** 允许调用设备资产接口的账号，已去重并转小写。 */
  accounts: readonly string[];
}

/** DEVICE_ASSET_CLIENT_ACCOUNTS 未配置时接口不注册。 */
export function loadDeviceAssetClientConfig(env: NodeJS.ProcessEnv = process.env): DeviceAssetClientConfig | undefined {
  const raw = env.DEVICE_ASSET_CLIENT_ACCOUNTS?.trim();
  if (!raw) return undefined;
  const accounts = [...new Set(raw.split(",").map(value => value.trim().toLowerCase()).filter(Boolean))];
  return accounts.length ? { accounts } : undefined;
}
