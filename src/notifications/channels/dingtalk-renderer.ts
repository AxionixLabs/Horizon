import { dingTalkBrowserUrl } from "../../dingtalk.js";
import type { NotificationLink, RenderedMessage } from "../types.js";

const encode = (value: string) => encodeURIComponent(value).replace(/[!'()*]/g,
  character => `%${character.charCodeAt(0).toString(16).toUpperCase()}`);
const page = (url: string) => `dingtalk://dingtalkclient/page/link?url=${encode(url)}`;

function destination(link: NotificationLink, title = ""): string {
  if (!link.openIn) return link.url;
  const url = new URL(link.url);
  if (!["http:", "https:"].includes(url.protocol)) throw new Error("Notification links must use HTTP or HTTPS");
  if (link.openIn === "workspace") {
    url.searchParams.set("ddtab", "true");
    return page(url.href);
  }
  if (link.openIn === "window") return `${page(link.url)}&popup_wnd=true&width=1400&height=800&title=${encode(title)}`;
  if (link.openIn === "sidebar") return `${page(link.url)}&pc_slide=true`;
  return dingTalkBrowserUrl(link.url);
}

function actionDestination(action: NotificationLink & { title: string }): string {
  if (!action.openIn) return action.url;
  // Desktop window flags never reach mobile; phones open the original page in full.
  return `dingtalk://dingtalkclient/action/open_platform_link?pcLink=${encode(destination(action, action.title))}`
    + `&mobileLink=${encode(page(action.url))}`;
}

/** Channel-specific navigation is applied only when sending; stored facts retain their original URLs. */
export function renderDingTalkMessage(message: RenderedMessage): RenderedMessage {
  let markdown = message.markdown;
  for (const link of message.links ?? []) markdown = markdown.split(`](${link.url})`).join(`](${destination(link)})`);
  return { ...message, markdown,
    ...(message.actions ? { actions: message.actions.map(action => ({ ...action, url: actionDestination(action) })) } : {}) };
}
