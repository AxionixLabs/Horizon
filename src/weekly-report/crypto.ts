import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import type { WeeklyReportConfig } from "./config.js";

const ALGORITHM = "aes-256-gcm";

export function encryptConnectionUrl(url: string, config: WeeklyReportConfig): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv(ALGORITHM, config.encryptionKey, iv);
  const encrypted = Buffer.concat([cipher.update(url, "utf8"), cipher.final()]);
  return `v1.${iv.toString("base64url")}.${cipher.getAuthTag().toString("base64url")}.${encrypted.toString("base64url")}`;
}

export function decryptConnectionUrl(value: string, config: WeeklyReportConfig): string {
  const parts = value.split(".");
  if (parts.length !== 4 || parts[0] !== "v1") throw new Error("Invalid encrypted connection");
  try {
    const decipher = createDecipheriv(ALGORITHM, config.encryptionKey, Buffer.from(parts[1]!, "base64url"));
    decipher.setAuthTag(Buffer.from(parts[2]!, "base64url"));
    return Buffer.concat([decipher.update(Buffer.from(parts[3]!, "base64url")), decipher.final()]).toString("utf8");
  } catch {
    throw new Error("Unable to decrypt connection");
  }
}

export function validateConnectionUrl(value: unknown): string {
  if (typeof value !== "string" || value.length > 4_000) throw new Error("url is required");
  let url: URL;
  try { url = new URL(value.trim()); } catch { throw new Error("url must be a valid DingTalk MCP URL"); }
  if (url.protocol !== "https:" || url.hostname !== "mcp-gw.dingtalk.com" || url.username || url.password || url.hash
    || !url.searchParams.get("key")) throw new Error("url must be a DingTalk HTTPS gateway URL with a key");
  return url.href;
}
