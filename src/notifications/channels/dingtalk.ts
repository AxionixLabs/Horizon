import type { DomainEvent } from "../../events/types.js";
import { sendDingTalk, sendDingTalkCard } from "../../dingtalk.js";
import type { DeliveryResult, NotificationChannel, RenderedMessage } from "../types.js";
import { renderDingTalkMessage } from "./dingtalk-renderer.js";

export class DingTalkChannel implements NotificationChannel {
  constructor(
    private readonly accessToken: string,
    private readonly secret: string,
    private readonly timeoutMs: number,
    readonly name = "dingtalk",
  ) {}

  async send(message: RenderedMessage, _event: DomainEvent): Promise<DeliveryResult> {
    message = renderDingTalkMessage(message);
    if (message.actions?.length) {
      await sendDingTalkCard(this.accessToken, this.secret, message.title, message.markdown, message.actions, this.timeoutMs,
        message.atAll, message.atUserIds);
    } else {
      await sendDingTalk(this.accessToken, this.secret, message.title, message.markdown, this.timeoutMs, message.atAll, message.atUserIds);
    }
    return { channel: this.name, status: "sent", sentAt: new Date().toISOString() };
  }
}
