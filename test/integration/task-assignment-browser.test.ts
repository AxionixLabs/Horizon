import assert from "node:assert/strict";
import { existsSync, mkdirSync } from "node:fs";
import { it } from "node:test";
import { chromium } from "playwright-core";
import { createRelayApplication } from "../../src/application.js";
import { createRelayHttpServer } from "../../src/server.js";
import { createManagementUiModule } from "../../src/management-ui/module.js";
import { createReleaseTestingModule } from "../../src/release-testing/module.js";
import { createAssignmentNotificationModule } from "../../src/release-testing/assignment-module.js";
import { SecurityService } from "../../src/security/service.js";
import { createSecurityModule } from "../../src/security/module.js";
import { loadAuthConfig } from "../../src/security/auth-config.js";
import { newAuthUser } from "../../src/security/repository.js";
import { hashPassword } from "../../src/security/password.js";
import { assignmentFixture } from "../helpers/assignment-fixture.js";
import { listenForBrowser } from "../helpers/browser-server.js";

const executablePath = [chromium.executablePath(), "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "/usr/bin/chromium"].find(existsSync);
it("creates and reassigns with a stable inline notification choice, retries failure, and opens a task after login", { skip: !executablePath, timeout: 90000 }, async () => {
  const f = await assignmentFixture();
  const security = new SecurityService(loadAuthConfig({ AUTH_BOOTSTRAP_USERNAME: "root", AUTH_BOOTSTRAP_PASSWORD: "test-password-123" }), undefined, () => f.repository.listPersonnel());
  const app = createRelayApplication([createSecurityModule(security), createManagementUiModule(),
    createReleaseTestingModule(f.repository, { assignmentNotifications: f.config }), createAssignmentNotificationModule(f.repository, f.notifications, f.config)]).setAuthenticator(security);
  const remove = app.events.subscribe("task_assignment", event => f.delivery.handle(event).then(() => undefined));
  const removeRetry = app.capabilities.register({ name: "notifications.tasks.retry", access: "action", description: "Fixture retry", inputSchema: { type: "object" }, execute: value => f.delivery.retry((value as { id: string }).id) });
  await app.initialize();
  await security.repository.saveUser(newAuthUser({ username: "owner", displayName: "肖强", personnelUserId: "dd-owner", passwordHash: hashPassword("test-password-123"), roles: ["member"], active: true }));
  const server = createRelayHttpServer({ notificationQueue: { driver: "inline" } }, app), base = await listenForBrowser(server);
  const browser = await chromium.launch({ executablePath, headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, reducedMotion: "reduce" }); page.setDefaultTimeout(10000);
  const errors: string[] = []; page.on("pageerror", error => errors.push(error.message));
  const login = async (username: string) => {
    await page.getByLabel("账号", { exact: true }).fill(username); await page.getByLabel("密码", { exact: true }).fill("test-password-123");
    await page.getByRole("button", { name: "登录", exact: true }).click(); await page.locator("#app-shell").waitFor();
  };
  try {
    await page.goto(base + "/management#tasks"); await login("root");
    await page.locator("#new-candidate").click(); await page.locator("#candidate-title").fill("派发通知页面验收");
    const footer = await page.locator(".new-task-backdrop .form-foot").boundingBox();
    await page.locator("#candidate-owner-select > button").click(); await page.locator('#candidate-owner-options [data-value="owner"]').click();
    await page.waitForFunction(() => document.querySelector(".assignment-notice-state")?.textContent?.includes("保存后通知"));
    assert(await page.getByRole("checkbox", { name: "群内通知" }).isChecked());
    assert.deepEqual(await page.locator(".new-task-backdrop .form-foot").boundingBox(), footer);
    assert.equal(f.messages.length, 0);
    mkdirSync(".artifacts/task-assignment", { recursive: true });
    await page.locator("#modal").screenshot({ path: ".artifacts/task-assignment/create.png" });
    f.setFailure(true);
    const [created] = await Promise.all([page.waitForResponse(response => response.request().method() === "POST" && response.url().endsWith("/management/tasks")), page.getByRole("button", { name: "创建任务", exact: true }).click()]);
    assert.equal(created.status(), 201, await created.text());
    await page.locator(`[data-task-open="${(await created.json() as { id: string }).id}"]`).click();
    await page.locator("#evidence-modal").waitFor();
    await page.waitForFunction(() => document.querySelector(".assignment-notice-state")?.textContent?.includes("发送失败"));
    const task = (await f.repository.listCandidates()).find(task => task.title === "派发通知页面验收")!;
    assert.equal(task.assignees!.ownerId, "owner");
    f.setFailure(false);
    await page.locator(".assignment-notice-retry").click();
    await page.waitForFunction(() => document.querySelector(".assignment-notice-state")?.textContent?.includes("已发送"));
    assert.equal(f.messages.length, 1);
    await page.getByRole("button", { name: "派发通知记录", exact: true }).click();
    await page.locator(".assignment-history-popover:popover-open").waitFor();
    assert.match(await page.locator(".assignment-history-popover").innerText(), /肖强.*已发送/s);
    await page.keyboard.press("Escape"); assert(await page.locator("#evidence-modal").isVisible());
    const chooseNext = async () => { await page.locator("#detail-owner-select > button").click(); await page.locator('#detail-owner-options [data-value="next"]').click(); };
    await chooseNext();
    for (const width of [1440, 768, 390, 320]) {
      await page.setViewportSize({ width, height: 1000 });
      await page.locator(".assignment-owner-field").scrollIntoViewIfNeeded();
      const field = await page.locator(".assignment-owner-field").boundingBox();
      assert(field && field.x >= 0 && field.x + field.width <= width);
      assert(await page.locator(".assignment-owner-field").evaluate(node => node.scrollWidth <= node.clientWidth));
      const choice = await page.locator(".assignment-notify-choice").boundingBox();
      assert(choice && choice.x >= field.x && choice.x + choice.width <= field.x + field.width + 1);
      const picker = await page.locator("#detail-owner-select > button").boundingBox();
      assert(picker && choice.y + choice.height <= picker.y, "notification choice must stay in the label row");
      const before = await page.locator(".detail-footer").boundingBox();
      await page.getByRole("checkbox", { name: "群内通知" }).uncheck();
      assert.deepEqual(await page.locator(".detail-footer").boundingBox(), before);
      await page.locator("#evidence-modal").screenshot({ path: `.artifacts/task-assignment/detail-${width}.png` });
      await page.getByRole("checkbox", { name: "群内通知" }).check();
    }
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.getByRole("checkbox", { name: "群内通知" }).uncheck();
    await page.locator("#save-state").click();
    await page.waitForFunction(() => document.querySelector(".assignment-notice-state")?.textContent === "未通知");
    assert.equal(f.messages.length, 1);
    await page.context().clearCookies();
    const url = new URL(f.messages[0]!.message.actions![0]!.url);
    await page.goto(base + url.pathname + url.search + url.hash); await login("owner");
    await page.locator("#evidence-modal").waitFor();
    assert.match(await page.locator("#evidence-modal").innerText(), /派发通知页面验收/);
    const forbidden = await page.request.post(`${base}/api/v1/management/tasks/${task.id}/assignment-notifications/retry`, { data: { id: (await f.assignments.status(task.id)).history[0]!.id } });
    assert.equal(forbidden.status(), 403);
    assert.deepEqual(errors, []);
  } catch (error) { await page.screenshot({ path: ".artifacts/task-assignment/failure.png" }); throw error; }
  finally { await browser.close(); remove(); removeRetry(); await app.dispose(); await f.delivery.close(); server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); }
});
