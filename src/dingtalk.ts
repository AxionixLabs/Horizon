import { createHmac } from "node:crypto";

type DingTalkAt = { isAtAll: boolean; atUserIds?: string[] };

type DingTalkPayload =
  | { msgtype: "actionCard"; actionCard: { title: string; text: string;
      btnOrientation: "1"; btns: Array<{ title: string; actionURL: string }> }; at?: DingTalkAt }
  | { msgtype: "markdown"; markdown: { title: string; text: string }; at?: DingTalkAt }
  | { msgtype: "text"; text: { content: string } };

async function deliverDingTalk(
  accessToken: string,
  secret: string,
  title: string,
  content: string,
  payload: DingTalkPayload,
  timeoutMs: number,
): Promise<void> {
  const supplementaryCodePoints = [...new Set(Array.from(content)
    .map((character) => character.codePointAt(0) ?? 0)
    .filter((codePoint) => codePoint > 0xffff)
    .map((codePoint) => `U+${codePoint.toString(16).toUpperCase()}`))];
  console.info(JSON.stringify({
    event: "dingtalk.delivery.request",
    msgtype: payload.msgtype,
    title,
    contentBytes: Buffer.byteLength(content, "utf8"),
    supplementaryCodePoints,
  }));

  const timestamp = Date.now().toString();
  const signature = createHmac("sha256", secret)
    .update(`${timestamp}\n${secret}`, "utf8")
    .digest("base64");
  const url = new URL("https://oapi.dingtalk.com/robot/send");
  url.searchParams.set("access_token", accessToken);
  url.searchParams.set("timestamp", timestamp);
  url.searchParams.set("sign", signature);

  const response = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json; charset=utf-8" },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const raw = await response.text();
  let result: { errcode?: number; errmsg?: string };
  try { result = JSON.parse(raw) as typeof result; }
  catch { throw new Error(`DingTalk returned invalid JSON (HTTP ${response.status})`); }
  console.info(JSON.stringify({
    event: "dingtalk.delivery.response",
    msgtype: payload.msgtype,
    httpStatus: response.status,
    errcode: result.errcode ?? null,
  }));
  if (!response.ok || result.errcode !== 0) {
    throw new Error(`DingTalk failed (HTTP ${response.status}, errcode ${result.errcode ?? "unknown"}): ${result.errmsg ?? "unknown error"}`);
  }
}

export async function sendDingTalk(
  accessToken: string,
  secret: string,
  title: string,
  markdown: string,
  timeoutMs: number,
  atAll = false,
  atUserIds: string[] = [],
): Promise<void> {
  await deliverDingTalk(accessToken, secret, title, markdown, {
    msgtype: "markdown",
    markdown: { title, text: markdown },
    ...(atAll || atUserIds.length ? { at: { isAtAll: atAll, ...(atUserIds.length ? { atUserIds } : {}) } } : {}),
  }, timeoutMs);
}

export async function sendDingTalkText(
  accessToken: string,
  secret: string,
  title: string,
  content: string,
  timeoutMs: number,
): Promise<void> {
  await deliverDingTalk(accessToken, secret, title, content, {
    msgtype: "text",
    text: { content },
  }, timeoutMs);
}

/** PC 端在外部浏览器打开；编码括号，避免截断 Markdown 链接。 */
export function dingTalkBrowserUrl(url: string): string {
  const encoded = encodeURIComponent(url).replace(/[!'()*]/g, character => `%${character.charCodeAt(0).toString(16).toUpperCase()}`);
  return `dingtalk://dingtalkclient/page/link?url=${encoded}&pc_slide=false`;
}

/** 所有按钮独立跳转，单按钮也不设置整卡链接；保留原提醒规则。 */
export async function sendDingTalkCard(
  accessToken: string, secret: string, title: string, markdown: string,
  actions: Array<{ title: string; url: string }>, timeoutMs: number,
  atAll = false, atUserIds: string[] = [],
): Promise<void> {
  await deliverDingTalk(accessToken, secret, title, markdown, {
    msgtype: "actionCard",
    actionCard: { title, text: markdown, btnOrientation: "1",
      btns: actions.map((action) => ({ title: action.title, actionURL: action.url })) },
    ...(atAll || atUserIds.length ? { at: { isAtAll: atAll, ...(atUserIds.length ? { atUserIds } : {}) } } : {}),
  }, timeoutMs);
}
