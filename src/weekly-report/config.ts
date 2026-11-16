import { Buffer } from "node:buffer";

export interface WeeklyReportConfig {
  enabled: boolean;
  encryptionKey: Buffer;
  notificationWebhookUrl?: string;
  contactMcpUrl?: string;
}

function connectorUrl(value: string): string {
  try {
    const url = new URL(value.trim());
    if (url.protocol !== "https:" || url.hostname !== "connector.dingtalk.com" || url.port
      || url.username || url.password || url.search || url.hash
      || !/^\/webhook\/flow\/[a-zA-Z0-9_-]+\/?$/.test(url.pathname)) throw new Error();
    return url.href;
  } catch { throw new Error("WEEKLY_REPORT_NOTIFY_WEBHOOK_URL must be a DingTalk connector HTTPS flow URL"); }
}

function contactMcpUrl(value: string): string {
  try {
    const url = new URL(value.trim());
    if (url.protocol !== "https:" || url.hostname !== "mcp-gw.dingtalk.com" || url.port
      || url.username || url.password || url.hash || !url.searchParams.get("key")) throw new Error();
    return url.href;
  } catch { throw new Error("DINGTALK_CONTACT_MCP_URL must use the DingTalk HTTPS gateway with a key"); }
}

function decodeKey(value: string): Buffer {
  const trimmed = value.trim();
  const key = Buffer.from(trimmed, "base64");
  if (key.length !== 32 || !/^[A-Za-z0-9+/]+={0,2}$/.test(trimmed)) {
    throw new Error("WEEKLY_REPORT_ENCRYPTION_KEY must be a base64 encoded 32-byte key");
  }
  return key;
}

export function loadWeeklyReportConfig(env: NodeJS.ProcessEnv = process.env): WeeklyReportConfig | undefined {
  const flag = env.WEEKLY_REPORT_ENABLED?.trim() || "false";
  if (flag !== "true" && flag !== "false") throw new Error("WEEKLY_REPORT_ENABLED must be true or false");
  const rawKey = env.WEEKLY_REPORT_ENCRYPTION_KEY?.trim();
  if (!rawKey) {
    if (flag === "true") throw new Error("WEEKLY_REPORT_ENCRYPTION_KEY is required when weekly reports are enabled");
    return undefined;
  }
  if (flag !== "true") return undefined;
  if (/[^\x21-\x7e]/.test(rawKey)) throw new Error("WEEKLY_REPORT_ENCRYPTION_KEY must be a single line");
  const rawWebhook = env.WEEKLY_REPORT_NOTIFY_WEBHOOK_URL?.trim();
  const rawContact = env.DINGTALK_CONTACT_MCP_URL?.trim();
  if (rawWebhook && !rawContact) throw new Error("WEEKLY_REPORT_NOTIFY_WEBHOOK_URL requires DINGTALK_CONTACT_MCP_URL");
  return { enabled: flag === "true", encryptionKey: decodeKey(rawKey),
    ...(rawWebhook ? { notificationWebhookUrl: connectorUrl(rawWebhook) } : {}),
    ...(rawContact && rawWebhook ? { contactMcpUrl: contactMcpUrl(rawContact) } : {}) };
}
