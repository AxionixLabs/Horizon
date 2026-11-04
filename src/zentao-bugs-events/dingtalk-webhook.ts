import { DingTalkContactMcp } from "../integrations/dingtalk-contact-mcp.js";
import type { LogSubmissionNotificationInput, LogSubmissionNotificationReceipt,
  LogSubmissionNotifier, LogSubmissionUserDirectory } from "./types.js";

export interface DingTalkLogSubmissionPayload {
  eventId: "relayhub";
  occurredAt: string;
  schemaVersion: 1;
  level: "warning";
  eventType: "zentao_bug_not_created";
  source: "relayhub";
  title: string;
  userId: string;
  content: string;
}

export function validateDingTalkLogSubmissionConnectorUrl(value: string): string {
  try {
    const url = new URL(value.trim());
    if (url.protocol !== "https:" || url.hostname !== "connector.dingtalk.com" || url.port
      || url.username || url.password || url.search || url.hash
      || !/^\/webhook\/flow\/[a-zA-Z0-9_-]+\/?$/.test(url.pathname)) throw new Error();
    return url.href;
  } catch { throw new Error("ZENTAO_BUGS_NOTIFY_WEBHOOK_URL must be a DingTalk connector HTTPS flow URL"); }
}

export function validateDingTalkLogSubmissionContactMcpUrl(value: string): string {
  try {
    const url = new URL(value.trim());
    if (url.protocol !== "https:" || url.hostname !== "mcp-gw.dingtalk.com" || url.port
      || url.username || url.password || !url.searchParams.get("key") || url.hash) throw new Error();
    return url.href;
  } catch { throw new Error("DINGTALK_CONTACT_MCP_URL must use the DingTalk HTTPS gateway with a key"); }
}

interface ContactClient {
  initialize(): Promise<void>;
  searchUserIdsByName(name: string): Promise<string[]>;
  close(): Promise<void>;
}

export class DingTalkLogSubmissionUserDirectory implements LogSubmissionUserDirectory {
  private readonly url: string;

  constructor(url: string, private readonly createClient: (url: string, signal: AbortSignal) => ContactClient
    = (value, signal) => new DingTalkContactMcp(value, signal)) {
    this.url = validateDingTalkLogSubmissionContactMcpUrl(url);
  }

  async resolveUserId(name: string, signal?: AbortSignal): Promise<string> {
    const query = name.trim();
    if (!query || Array.from(query).length > 100 || /[\r\n\u0000]/.test(query)) {
      throw new Error("DingTalk user identity unavailable");
    }
    const requestSignal = signal ?? AbortSignal.timeout(30_000);
    const client = this.createClient(this.url, requestSignal);
    try {
      await client.initialize();
      const ids = await client.searchUserIdsByName(query);
      if (ids.length !== 1) throw new Error();
      return ids[0]!;
    } catch { throw new Error("DingTalk user identity unavailable"); }
    finally { await client.close(); }
  }
}

function accepted(value: unknown): boolean {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const result = value as Record<string, unknown>;
  return result.success !== false
    && !["error", "fail", "failed", "failure"].includes(String(result.status).toLowerCase())
    && (result.errcode === undefined || String(result.errcode) === "0")
    && (result.code === undefined || ["0", "200", "success", "ok"].includes(String(result.code).toLowerCase()));
}

export class DingTalkLogSubmissionNotifier implements LogSubmissionNotifier {
  private readonly url: string;

  constructor(url: string, private readonly timeoutMs = 20_000,
    private readonly request: typeof fetch = fetch) {
    this.url = validateDingTalkLogSubmissionConnectorUrl(url);
  }

  async notify(input: LogSubmissionNotificationInput,
    signal?: AbortSignal): Promise<LogSubmissionNotificationReceipt> {
    const occurredAt = new Date().toISOString();
    const payload: DingTalkLogSubmissionPayload = {
      eventId: "relayhub",
      occurredAt,
      schemaVersion: 1,
      level: "warning",
      eventType: "zentao_bug_not_created",
      source: "relayhub",
      title: input.title,
      userId: input.userId,
      content: [`• 不提单原因：${input.reason}`, "• 操作步骤：",
        ...input.steps.map((step, index) => `  ${index + 1}. ${step}`)].join("\n"),
    };
    try {
      const requestSignal = signal
        ? AbortSignal.any([signal, AbortSignal.timeout(this.timeoutMs)]) : AbortSignal.timeout(this.timeoutMs);
      const response = await this.request(this.url, { method: "POST",
        headers: { "content-type": "application/json", Accept: "application/json" },
        body: JSON.stringify(payload), redirect: "error", credentials: "omit", signal: requestSignal });
      if (!response.ok) throw new Error();
      const body = await response.text();
      if (body.trim() && !accepted(JSON.parse(body))) throw new Error();
      return { status: "accepted", occurredAt, userId: input.userId };
    } catch { throw new Error("DingTalk log submission notification was not accepted"); }
  }
}
