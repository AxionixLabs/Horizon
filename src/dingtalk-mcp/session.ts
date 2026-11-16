import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { DingTalkMcpSessionConfig } from "./config.js";

export class DingTalkMcpSessionError extends Error {
  constructor(readonly code: "login_required" | "session_unavailable" | "upstream_unavailable" | "invalid_response" | "stopped") {
    super(`DingTalk MCP ${code}`);
  }
}

export interface SessionCookie {
  name: string;
  value: string;
  domain: string;
  path: string;
  expires: number;
  secure: boolean;
}

export function validateCookies(value: unknown): SessionCookie[] {
  if (!Array.isArray(value) || !value.length || value.length > 100) throw new DingTalkMcpSessionError("login_required");
  return value.map((cookie: unknown) => {
    if (!cookie || typeof cookie !== "object") throw new DingTalkMcpSessionError("session_unavailable");
    const c = cookie as Record<string, unknown>;
    if (typeof c.name !== "string" || !/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(c.name)
      || typeof c.value !== "string" || /[\x00-\x20\x7f;,]/.test(c.value) || c.value.length > 16_384
      || !["aihub.dingtalk.com", ".aihub.dingtalk.com", "login.dingtalk.com", ".login.dingtalk.com", ".dingtalk.com", "dingtalk.com"].includes(String(c.domain))
      || typeof c.path !== "string" || !c.path.startsWith("/") || /[\r\n]/.test(c.path)
      || typeof c.expires !== "number" || !Number.isFinite(c.expires) || typeof c.secure !== "boolean") {
      throw new DingTalkMcpSessionError("session_unavailable");
    }
    return { name: c.name, value: c.value, domain: String(c.domain), path: c.path, expires: c.expires, secure: c.secure };
  });
}

export interface SessionStore {
  read(): Promise<SessionCookie[]>;
  write(cookies: SessionCookie[]): Promise<void>;
}

/** Only encrypted, instance-bound cookies are persisted; the URL is fetched afresh. */
export class EncryptedSessionStore implements SessionStore {
  private readonly path: string;
  constructor(private readonly config: DingTalkMcpSessionConfig) {
    this.path = join(config.directory, `session-${config.instanceId}.enc`);
  }

  async read(): Promise<SessionCookie[]> {
    try {
      const raw = await readFile(this.path, "utf8");
      const parts = raw.split(".");
      if (parts.length !== 4 || parts[0] !== "v1" || raw.length > 3_000_000) throw new Error();
      const decipher = createDecipheriv("aes-256-gcm", this.config.encryptionKey, Buffer.from(parts[1]!, "base64url"));
      decipher.setAAD(Buffer.from(this.config.instanceId));
      decipher.setAuthTag(Buffer.from(parts[2]!, "base64url"));
      return validateCookies(JSON.parse(Buffer.concat([
        decipher.update(Buffer.from(parts[3]!, "base64url")), decipher.final(),
      ]).toString("utf8")));
    } catch (error) {
      if ((error as NodeJS.ErrnoException)?.code === "ENOENT") throw new DingTalkMcpSessionError("login_required");
      throw new DingTalkMcpSessionError("session_unavailable");
    }
  }

  async write(cookies: SessionCookie[]): Promise<void> {
    const temporary = `${this.path}.${randomBytes(8).toString("hex")}.tmp`;
    try {
      const iv = randomBytes(12);
      const cipher = createCipheriv("aes-256-gcm", this.config.encryptionKey, iv);
      cipher.setAAD(Buffer.from(this.config.instanceId));
      const encrypted = Buffer.concat([cipher.update(JSON.stringify(validateCookies(cookies)), "utf8"), cipher.final()]);
      const value = `v1.${iv.toString("base64url")}.${cipher.getAuthTag().toString("base64url")}.${encrypted.toString("base64url")}`;
      await mkdir(this.config.directory, { recursive: true, mode: 0o700 });
      await writeFile(temporary, value, { mode: 0o600, flag: "wx" });
      await rename(temporary, this.path);
    } catch { throw new DingTalkMcpSessionError("session_unavailable"); }
    finally { await unlink(temporary).catch(() => undefined); }
  }
}
