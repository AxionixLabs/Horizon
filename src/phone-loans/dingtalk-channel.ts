import { renderDingTalkMessage } from "../notifications/channels/dingtalk-renderer.js";
import type { DeliveryResult, NotificationChannel, RenderedMessage } from "../notifications/types.js";
import { PHONE_LOAN_DIRECT_CHANNEL, type PhoneLoanDingTalkDirectConfig } from "./config.js";

const TOKEN_ENDPOINT = "https://api.dingtalk.com/v1.0/oauth2/accessToken";
const MESSAGE_ENDPOINT = "https://api.dingtalk.com/v1.0/robot/oToMessages/batchSend";
const MAX_RECIPIENTS = 100;

function recipients(value: unknown): string[] {
  if (!Array.isArray(value) || value.length === 0
    || !value.every((id): id is string => typeof id === "string" && id.length > 0 && !/\s|[\u0000-\u001f\u007f]/.test(id))) {
    throw new Error("DingTalk phone loan notification has invalid recipients");
  }
  const unique = [...new Set(value)];
  if (unique.length > MAX_RECIPIENTS) throw new Error("DingTalk phone loan notification exceeds 100 recipients");
  return unique;
}

function emptyRejectionList(value: unknown): boolean {
  return value === undefined || (Array.isArray(value) && value.length === 0);
}

export class DingTalkPhoneLoanDirectChannel implements NotificationChannel {
  readonly name = PHONE_LOAN_DIRECT_CHANNEL;
  private token?: { value: string; expiresAt: number };
  private tokenRequest?: Promise<string>;

  constructor(
    private readonly config: PhoneLoanDingTalkDirectConfig,
    private readonly timeoutMs: number,
    private readonly request: typeof fetch = fetch,
  ) {}

  private async fetchToken(): Promise<string> {
    const requestedAt = Date.now();
    try {
      const response = await this.request(TOKEN_ENDPOINT, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ appKey: this.config.appKey, appSecret: this.config.appSecret }),
        redirect: "error",
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      if (!response.ok) throw new Error();
      const body = await response.json() as { accessToken?: unknown; expireIn?: unknown } | null;
      const accessToken = body?.accessToken;
      const expireIn = body?.expireIn;
      if (typeof accessToken !== "string" || !accessToken || /\s/.test(accessToken)
        || typeof expireIn !== "number" || !Number.isSafeInteger(expireIn) || expireIn <= 0) throw new Error();
      const renewEarlyMs = Math.min(60_000, expireIn * 100);
      this.token = { value: accessToken, expiresAt: requestedAt + expireIn * 1000 - renewEarlyMs };
      return accessToken;
    } catch {
      throw new Error("DingTalk phone loan application authentication failed");
    }
  }

  private accessToken(): Promise<string> {
    if (this.token && this.token.expiresAt > Date.now()) return Promise.resolve(this.token.value);
    this.tokenRequest ??= this.fetchToken().finally(() => { this.tokenRequest = undefined; });
    return this.tokenRequest;
  }

  async send(message: RenderedMessage): Promise<DeliveryResult> {
    const userIds = recipients(message.data?.userIds);
    const rendered = renderDingTalkMessage(message);
    const links = rendered.actions?.map(action => `[${action.title}](${action.url})`) ?? [];
    const text = [rendered.markdown, ...links].join("\n\n");
    const token = await this.accessToken();
    try {
      const response = await this.request(MESSAGE_ENDPOINT, {
        method: "POST",
        headers: { "content-type": "application/json", "x-acs-dingtalk-access-token": token },
        body: JSON.stringify({
          robotCode: this.config.robotCode,
          userIds,
          msgKey: "sampleMarkdown",
          msgParam: JSON.stringify({ title: rendered.title, text }),
        }),
        redirect: "error",
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      if (response.status === 401 && this.token?.value === token) this.token = undefined;
      if (!response.ok) throw new Error();
      const body = await response.json() as {
        processQueryKey?: unknown;
        invalidStaffIdList?: unknown;
        flowControlledStaffIdList?: unknown;
        success?: unknown;
        code?: unknown;
      } | null;
      if (typeof body?.processQueryKey !== "string" || !body.processQueryKey.trim() || body.success === false
        || (body.code !== undefined && body.code !== 0 && body.code !== "0")
        || !emptyRejectionList(body.invalidStaffIdList) || !emptyRejectionList(body.flowControlledStaffIdList)) {
        throw new Error();
      }
      return { channel: this.name, status: "sent", sentAt: new Date().toISOString() };
    } catch {
      throw new Error("DingTalk did not confirm acceptance of the phone loan notification");
    }
  }
}
