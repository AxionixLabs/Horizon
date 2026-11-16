import { chromium } from "playwright-core";
import { detailUrl, loadDingTalkMcpSessionConfig } from "./config.js";
import { EncryptedSessionStore, validateCookies } from "./session.js";
import { fetchEndpoint } from "./client.js";

// A separate interactive bootstrap: the API never starts a browser or receives a password.
try {
  const config = loadDingTalkMcpSessionConfig();
  if (!config) throw new Error("disabled");
  const browser = await chromium.launch({ headless: false, ...(config.browserPath
    ? { executablePath: config.browserPath } : { channel: "chrome" }) });
  try {
    const context = await browser.newContext();
    const page = await context.newPage();
    console.log("请在打开的钉钉页面扫码登录并选择组织，最多等待 5 分钟。");
    await page.goto(detailUrl(config.instanceId), { waitUntil: "domcontentloaded", timeout: 30_000 });
    await page.waitForURL(url => url.hostname === "aihub.dingtalk.com" && url.pathname === "/mcp/used/detail",
      { timeout: 300_000, waitUntil: "domcontentloaded" });
    const cookies = validateCookies(await context.cookies(detailUrl(config.instanceId)));
    const endpoint = await fetchEndpoint(config.instanceId, cookies, AbortSignal.timeout(30_000));
    await new EncryptedSessionStore(config).write(cookies);
    console.log(`已验证 ${endpoint.name}（实例 ${config.instanceId}），登录会话已加密保存。`);
  } finally { await browser.close(); }
} catch {
  console.error("钉钉登录未完成。请检查会话开关、加密密钥和 Chrome 路径后重试；不会输出 Cookie 或 MCP 密钥。");
  process.exitCode = 1;
}
