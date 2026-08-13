export interface Config {
  host: string;
  port: number;
  dingTalkAccessToken: string;
  dingTalkSecret: string;
  timeoutMs: number;
}

function required(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} is required`);
  return value;
}

export function loadConfig(): Config {
  const port = Number.parseInt(process.env.APP_PORT ?? "8000", 10);
  const timeoutMs = Number.parseInt(process.env.DELIVERY_TIMEOUT_MS ?? "10000", 10);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("APP_PORT must be a valid port");
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1) throw new Error("DELIVERY_TIMEOUT_MS must be positive");
  return {
    host: process.env.APP_HOST ?? "0.0.0.0",
    port,
    dingTalkAccessToken: required("DINGTALK_ACCESS_TOKEN"),
    dingTalkSecret: required("DINGTALK_SECRET"),
    timeoutMs,
  };
}
