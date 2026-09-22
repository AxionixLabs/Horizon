import { dingTalkBrowserUrl } from "../../dingtalk.js";
import type { NotificationLink, RenderedMessage } from "../types.js";

function destination(link: NotificationLink): string {
  if (!link.openIn) return link.url;
  const url = new URL(link.url);
  if (!["http:", "https:"].includes(url.protocol)) throw new Error("Notification links must use HTTP or HTTPS");
  const browser = dingTalkBrowserUrl(link.url);
  return link.openIn === "sidebar" ? browser.replace(/pc_slide=false$/, "pc_slide=true") : browser;
}

/** Channel-specific navigation is applied only when sending; stored facts retain their original URLs. */
export function renderDingTalkMessage(message: RenderedMessage): RenderedMessage {
  let markdown = message.markdown;
  for (const link of message.links ?? []) markdown = markdown.split(`](${link.url})`).join(`](${destination(link)})`);
  return { ...message, markdown,
    ...(message.actions ? { actions: message.actions.map(action => ({ ...action, url: destination(action) })) } : {}) };
}
