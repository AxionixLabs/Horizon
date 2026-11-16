import { DingTalkContactMcp, contactLookupStatus } from "../../integrations/dingtalk-contact-mcp.js";
import type { DomainEvent } from "../../events/types.js";
import type { DeliveryResult, NotificationChannel, RenderedMessage } from "../types.js";

export const DINGTALK_WEEKLY_REPORT_CHANNEL = "dingtalk-weekly-report-connector";

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error();
  return value as Record<string, unknown>;
}

function accepted(value: unknown): boolean {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const result = value as Record<string, unknown>;
  return result.success !== false
    && !["error", "fail", "failed", "failure"].includes(String(result.status).toLowerCase())
    && (result.errcode === undefined || String(result.errcode) === "0")
    && (result.code === undefined || ["0", "200", "success", "ok"].includes(String(result.code).toLowerCase()));
}

/** A connector channel that resolves an exact DingTalk user ID before delivery. */
export class DingTalkUserConnectorChannel implements NotificationChannel {
  constructor(private readonly url: string, private readonly contactMcpUrl: string,
    private readonly timeoutMs: number, readonly name: string, private readonly request: typeof fetch = fetch) {}

  async send(message: RenderedMessage, event: DomainEvent): Promise<DeliveryResult> {
    try {
      const data = object(message.data);
      const userName = typeof data.userName === "string" ? data.userName.trim() : "";
      if (!userName || userName.length > 100 || /[\r\n\u0000]/.test(userName)) throw new Error();
      const requestSignal = AbortSignal.timeout(this.timeoutMs);
      const contacts = new DingTalkContactMcp(this.contactMcpUrl, requestSignal, this.request);
      let userId: string;
      try {
        await contacts.initialize();
        const ids = await contacts.searchUserIdsByName(userName);
        if (contactLookupStatus(ids) !== "matched") throw new Error();
        userId = ids[0]!;
      } finally { await contacts.close(); }
      const payload = { ...data, eventId: event.id, occurredAt: event.occurredAt, userId };
      const response = await this.request(this.url, { method: "POST",
        headers: { "content-type": "application/json", Accept: "application/json" },
        body: JSON.stringify(payload), redirect: "error", credentials: "omit", signal: requestSignal });
      if (!response.ok) throw new Error();
      const body = await response.text();
      if (body.trim() && !accepted(JSON.parse(body))) throw new Error();
      return { channel: this.name, status: "sent", sentAt: new Date().toISOString(),
        reason: "connector accepted; downstream handling not confirmed" };
    } catch { throw new Error("DingTalk user connector acceptance was not confirmed"); }
  }
}
