import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { it } from "node:test";
import { chromium } from "playwright-core";
import { createRelayApplication } from "../../src/application.js";
import { createRelayHttpServer } from "../../src/server.js";
import { createManagementUiModule } from "../../src/management-ui/module.js";
import { createReleaseTestingModule } from "../../src/release-testing/module.js";
import { createTaskNotificationModule } from "../../src/release-testing/notification-module.js";
import { createSecurityModule } from "../../src/security/module.js";
import { SecurityService } from "../../src/security/service.js";
import { loadAuthConfig } from "../../src/security/auth-config.js";
import { taskNotificationFixture } from "../helpers/task-notification-fixture.js";
import { listenForBrowser } from "../helpers/browser-server.js";

const executablePath = [chromium.executablePath(), "C:/Program Files/Google/Chrome/Application/chrome.exe", "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "/usr/bin/chromium"].find(existsSync);
const uuidV4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

it("opens notifications, retries with the same request ID and adds platforms on an insecure HTTP origin", { skip: !executablePath, timeout: 40_000 }, async () => {
  const f = await taskNotificationFixture();
  const security = new SecurityService(loadAuthConfig({ AUTH_BOOTSTRAP_USERNAME: "root", AUTH_BOOTSTRAP_PASSWORD: "test-password-123" }));
  const app = createRelayApplication([createSecurityModule(security), createManagementUiModule(), createReleaseTestingModule(f.repository), createTaskNotificationModule(f.repository, f.notifications, f.config, f.reports)]).setAuthenticator(security);
  app.events.subscribe("task_notification", event => f.delivery.handle(event).then(() => undefined));
  await app.initialize();
  const server = createRelayHttpServer({ notificationQueue: { driver: "inline" } }, app);
  const base = (await listenForBrowser(server)).replace("127.0.0.1", "platform.test");
  // A regular HTTP hostname reproduces LAN browser restrictions; no secure-origin override.
  const browser = await chromium.launch({ headless: true, executablePath, args: ["--host-resolver-rules=MAP platform.test 127.0.0.1", "--no-proxy-server"] });
  const page = await browser.newPage(); page.setDefaultTimeout(8000);
  const errors: string[] = [], requests: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  try {
    await page.goto(`${base}/management?task=${f.task.id}#tasks`);
    assert.deepEqual(await page.evaluate(() => ({ secure: isSecureContext, uuid: typeof crypto.randomUUID, random: typeof crypto.getRandomValues })), { secure: false, uuid: "undefined", random: "function" });
    await page.getByLabel("账号", { exact: true }).fill("root"); await page.getByLabel("密码", { exact: true }).fill("test-password-123");
    await page.getByRole("button", { name: "登录", exact: true }).click();
    await page.locator("#preview-task-notification").click();
    const send = page.getByRole("button", { name: "发送通知 · 3 人", exact: true });
    await send.waitFor();
    assert.equal(f.messages.length, 0);
    await page.route("**/notifications/send", async route => {
      requests.push((route.request().postDataJSON() as { requestId: string }).requestId);
      const response = await route.fetch({ url: route.request().url().replace("platform.test", "127.0.0.1"), headers: { ...route.request().headers(), host: new URL(base).host } });
      // The server has sent the message, but the first response is lost at the browser.
      if (requests.length === 1) await route.fulfill({ status: 502, json: { error: "暂未收到发送结果，请重试确认" } });
      else await route.fulfill({ response });
    });
    await send.click();
    await page.locator(".task-notification-footer").getByText("暂未收到发送结果，请重试确认", { exact: true }).waitFor();
    assert.equal(f.messages.length, 1);
    await send.click();
    await page.locator(".task-notification-footer .primary").filter({ hasText: "已发送" }).waitFor();
    assert.match(requests[0]!, uuidV4);
    assert.deepEqual(requests, [requests[0], requests[0]], "retry preserves the idempotency key");
    assert.equal(f.messages.length, 1, "a lost response does not produce another notification");
    await page.getByRole("button", { name: "关闭通知预览", exact: true }).click();
    await page.locator("#preview-task-notification").click();
    await page.getByLabel("通知正文", { exact: true }).fill("下一次独立通知");
    await page.getByRole("button", { name: "重新读取任务", exact: true }).click();
    await send.click();
    await page.locator(".task-notification-footer .primary").filter({ hasText: "已发送" }).waitFor();
    assert.match(requests[2]!, uuidV4); assert.notEqual(requests[2], requests[0]);
    assert.equal(f.messages.length, 2);
    await page.getByRole("button", { name: "关闭通知预览", exact: true }).click();
    await page.locator(".detail-close").click();
    await page.goto(`${base}/management#settings`);
    await page.locator("#settings-platform > summary").click();
    await page.locator('[data-group-add="Neewer Home"]').click();
    await page.locator("#target-add-platform-select .custom-select-trigger").click();
    await page.getByRole("option", { name: "Windows", exact: true }).click();
    await page.locator("#target-add-submit").click();
    await page.locator("#target-add-modal").waitFor({ state: "hidden" });
    const target = (await f.repository.listTargets()).find(item => item.platform === "windows");
    assert(target); assert.match(target.id.replace(/^pc-windows-/, ""), uuidV4);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); await app.dispose(); await f.delivery.close(); }
});
