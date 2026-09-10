import type { DomainEvent } from "../../events/types.js";
import { sendDingTalk, sendDingTalkText } from "../../dingtalk.js";
import type { DeliveryResult, NotificationChannel, RenderedMessage } from "../types.js";

export class DingTalkChannel implements NotificationChannel {
  readonly name = "dingtalk";

  constructor(
    private readonly accessToken: string,
    private readonly secret: string,
    private readonly timeoutMs: number,
  ) {}

  async send(message: RenderedMessage, _event: DomainEvent): Promise<DeliveryResult> {
    if (message.text) {
      await sendDingTalkText(this.accessToken, this.secret, message.title, message.text, this.timeoutMs);
    } else {
      await sendDingTalk(this.accessToken, this.secret, message.title, message.markdown, this.timeoutMs);
    }
    return { channel: this.name, status: "sent", sentAt: new Date().toISOString() };
  }
}
