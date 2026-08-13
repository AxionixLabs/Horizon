import { createHmac } from "node:crypto";

export async function sendDingTalk(
  accessToken: string,
  secret: string,
  title: string,
  markdown: string,
  timeoutMs: number,
): Promise<void> {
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
    body: JSON.stringify({ msgtype: "markdown", markdown: { title, text: markdown } }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const raw = await response.text();
  let result: { errcode?: number; errmsg?: string };
  try { result = JSON.parse(raw) as typeof result; }
  catch { throw new Error(`DingTalk returned invalid JSON (HTTP ${response.status})`); }
  if (!response.ok || result.errcode !== 0) {
    throw new Error(`DingTalk failed (HTTP ${response.status}, errcode ${result.errcode ?? "unknown"}): ${result.errmsg ?? "unknown error"}`);
  }
}
