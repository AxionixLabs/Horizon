import { Buffer } from "node:buffer";

export interface WeeklyReportConfig {
  enabled: boolean;
  encryptionKey: Buffer;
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
  return { enabled: flag === "true", encryptionKey: decodeKey(rawKey) };
}
