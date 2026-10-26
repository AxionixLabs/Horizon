import type { DeliveryResult, NotificationChannel, RenderedMessage } from "../types.js";

/** A successful delivery confirms connector acceptance, not the downstream table write. */
export class DingTalkConnectorChannel implements NotificationChannel {
  constructor(private readonly url: string, private readonly timeoutMs: number,
    readonly name: string, private readonly request: typeof fetch = fetch) {}

  async send(message: RenderedMessage): Promise<DeliveryResult> {
    try {
      if (!message.data || typeof message.data !== "object" || Array.isArray(message.data)) throw new Error();
      const response = await this.request(this.url, { method: "POST",
        headers: { "content-type": "application/json", Accept: "application/json" },
        body: JSON.stringify(message.data), redirect: "error", credentials: "omit", signal: AbortSignal.timeout(this.timeoutMs) });
      if (!response.ok) throw new Error();
      const body = await response.text();
      if (body.trim()) {
        const result: unknown = JSON.parse(body);
        if (!result || typeof result !== "object" || Array.isArray(result)) throw new Error();
        const value = result as Record<string, unknown>;
        if (value.success === false || ["error", "fail", "failed", "failure"].includes(String(value.status).toLowerCase())
          || (value.errcode !== undefined && String(value.errcode) !== "0")
          || (value.code !== undefined && !["0", "200", "success", "ok"].includes(String(value.code).toLowerCase()))) throw new Error();
      }
      return { channel: this.name, status: "sent", sentAt: new Date().toISOString(),
        reason: "connector accepted; table write not confirmed" };
    } catch { throw new Error("DingTalk connector acceptance was not confirmed"); }
  }
}
