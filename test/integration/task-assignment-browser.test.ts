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
it("manually confirms owner notifications in the shared preview, preserves layout and retries, and opens tasks after login", { skip: !executablePath, timeout: 90000 }, async () => {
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
  const resize = async (width: number, height = 1000) => {
    await page.setViewportSize({ width, height });
    await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  };
  const errors: string[] = []; page.on("pageerror", error => errors.push(error.message));
  const login = async (username: string) => {
    await page.getByLabel("账号", { exact: true }).fill(username); await page.getByLabel("密码", { exact: true }).fill("test-password-123");
    await page.getByRole("button", { name: "登录", exact: true }).click(); await page.locator("#app-shell").waitFor();
  };
  try {
    await page.goto(base + "/management#tasks"); await login("root");
    await page.locator("#new-candidate").click();
    await page.locator("#project-id-select .custom-select-trigger").click();
    await page.locator("#project-id-select [data-value]").first().click();
    await page.locator("#candidate-title").fill("派发通知页面验收");
    const footer = await page.locator(".new-task-backdrop .form-foot").boundingBox();
    await page.locator("#candidate-owner-select > button").click(); await page.locator('#candidate-owner-options [data-value="owner"]').click();
    assert.equal(await page.getByRole("checkbox", { name: "群内通知" }).count(), 0);
    assert(await page.getByRole("button", { name: "通知主责", exact: true }).isDisabled());
    assert.deepEqual(await page.locator(".new-task-backdrop .form-foot").boundingBox(), footer);
    assert.equal(f.messages.length, 0);
    mkdirSync(".artifacts/task-assignment-manual", { recursive: true });
    const [created] = await Promise.all([page.waitForResponse(response => response.request().method() === "POST" && response.url().endsWith("/management/tasks")), page.getByRole("button", { name: "创建任务", exact: true }).click()]);
    assert.equal(created.status(), 201, await created.text());
    const task = (await f.repository.listCandidates()).find(task => task.title === "派发通知页面验收")!;
    await page.locator(`[data-task-open="${task.id}"]`).click();
    await page.locator("#evidence-modal").waitFor();
    await page.waitForFunction(() => document.querySelector(".assignment-notify-anchor [role=status]")?.textContent === "待通知");
    await f.assignments.flush(); assert.equal(f.messages.length, 0);
    await page.getByRole("button", { name: "通知主责", exact: true }).click();
    await page.getByRole("button", { name: "确认发送", exact: true }).waitFor();
    await page.waitForFunction(() => !!document.querySelector('.task-notification-bubble')?.textContent);
    assert.match(await page.locator(".task-notification-header").innerText(), /通知主责.*AstraQA App/s);
    assert.equal(await page.locator(".task-notification-mentions").innerText(), "@肖强");
    assert.equal(f.messages.length, 0);
    for (const width of [1440, 768, 390, 320]) {
      await resize(width);
      const dialog = page.locator(".task-notification-dialog");
      assert(await dialog.evaluate(node => node.scrollWidth <= node.clientWidth));
      const box = await dialog.boundingBox(); assert(box && box.x >= 0 && box.x + box.width <= width);
      const before = await page.locator(".task-notification-footer").boundingBox();
      await page.getByRole("tab", { name: "最近通知" }).click();
      assert.deepEqual(await page.locator(".task-notification-footer").boundingBox(), before);
      await page.getByRole("tab", { name: "通知预览" }).click();
      await page.locator("#task-notification-dialog").screenshot({ path: `.artifacts/task-assignment-manual/preview-${width}.png` });
    }
    await resize(1440);
    const previewFooter = await page.locator(".task-notification-footer").boundingBox();
    // A changed saved assignment cannot be sent from the old preview.
    await f.updateOwner(task.id, "next");
    await f.tasks.updateCandidate(task.id, { title: "派发通知页面验收 · Neewer Studio Tablet 跨平台适配与固件联调，包含多端回归与长周期暂停任务" }, { roles: ["admin"] });
    await page.getByRole("button", { name: "确认发送", exact: true }).click();
    await page.waitForFunction(() => document.querySelector(".task-notification-footer")?.textContent?.includes("已变化"));
    assert(await page.getByRole("button", { name: "确认发送", exact: true }).isDisabled());
    assert.deepEqual(await page.locator(".task-notification-footer").boundingBox(), previewFooter);
    assert.equal(f.messages.length, 0);
    await page.getByRole("button", { name: "重新读取任务", exact: true }).click();
    await page.waitForFunction(() => document.querySelector(".task-notification-mentions")?.textContent === "@张三");
    await resize(390, 844);
    await page.evaluate(() => { document.documentElement.dataset.theme = "ocean"; });
    assert(await page.locator(".task-notification-dialog").evaluate(node => node.scrollWidth <= node.clientWidth));
    await page.locator("#task-notification-dialog").screenshot({ path: ".artifacts/task-assignment-manual/long-dark-390.png" });
    await page.evaluate(() => { document.documentElement.dataset.theme = "blueprint"; });
    await resize(1440);
    f.setFailure(true);
    await page.getByRole("button", { name: "确认发送", exact: true }).click();
    await page.waitForFunction(() => document.querySelector(".task-notification-footer")?.textContent?.includes("发送失败"));
    assert.equal(f.messages.length, 0);
    assert.deepEqual(await page.locator(".task-notification-footer").boundingBox(), previewFooter);
    await page.getByRole("tab", { name: "最近通知" }).click();
    await page.locator(".task-notification-record summary").first().click();
    f.setFailure(false);
    await page.getByRole("button", { name: "重试原消息", exact: true }).click();
    await page.waitForFunction(() => document.querySelector(".task-notification-record-status")?.textContent === "已发送");
    assert.equal(f.messages.length, 1);
    await page.getByRole("button", { name: "关闭通知预览", exact: true }).click();
    await page.waitForFunction(() => document.querySelector(".assignment-notify-anchor [role=status]")?.textContent?.includes("已发送"));
    await page.getByRole("button", { name: "派发通知更多操作", exact: true }).click();
    await page.getByRole("button", { name: "再次通知", exact: true }).click();
    await page.getByRole("button", { name: "确认发送", exact: true }).click();
    await page.waitForFunction(() => document.querySelector(".task-notification-footer")?.textContent?.includes("已发送"));
    assert.equal(f.messages.length, 2);
    await page.getByRole("tab", { name: "最近通知" }).click();
    assert.equal(await page.locator(".task-notification-record").count(), 2);
    await page.locator("#task-notification-dialog").screenshot({ path: ".artifacts/task-assignment-manual/history.png" });
    await page.getByRole("button", { name: "关闭通知预览", exact: true }).click();
    // A lost response after delivery must recover the same receipt instead of offering a second send.
    await page.getByRole("button", { name: "派发通知更多操作", exact: true }).click();
    await page.getByRole("button", { name: "再次通知", exact: true }).click();
    await page.route("**/assignment-notifications/send", async route => { await route.fetch(); await route.abort("failed"); }, { times: 1 });
    await page.getByRole("button", { name: "确认发送", exact: true }).click();
    await page.waitForFunction(() => document.querySelector(".task-notification-footer [role=status]")?.textContent === "已发送");
    assert.equal(f.messages.length, 3);
    assert(await page.locator(".task-notification-footer .primary").isDisabled());
    await page.getByRole("button", { name: "关闭通知预览", exact: true }).click();
    // Unsaved owner changes never enable notification and must not move the footer.
    await page.locator("#detail-owner-select > button").click(); await page.locator('#detail-owner-options [data-value="owner"]').click();
    for (const width of [1440, 768, 390, 320]) {
      await resize(width);
      await page.locator(".assignment-owner-field").scrollIntoViewIfNeeded();
      const field = await page.locator(".assignment-owner-field").boundingBox();
      assert(field && field.x >= 0 && field.x + field.width <= width);
      assert(await page.locator(".assignment-owner-field").evaluate(node => node.scrollWidth <= node.clientWidth));
      const action = page.getByRole("button", { name: "通知主责", exact: true });
      assert(await action.isDisabled());
      await page.locator(".assignment-notify-anchor").focus();
      await page.getByRole("tooltip").filter({ hasText: "保存后可手动通知" }).waitFor();
      const button = await action.boundingBox(), picker = await page.locator("#detail-owner-select > button").boundingBox();
      assert(button && picker && button.y + button.height <= picker.y, "manual entry stays in the label row");
      await page.locator("#evidence-modal").screenshot({ path: `.artifacts/task-assignment-manual/detail-${width}.png` });
    }
    await resize(1440);
    await page.locator("#save-state").click();
    await page.waitForFunction(() => document.querySelector(".assignment-notify-anchor [role=status]")?.textContent === "待通知");
    await f.assignments.flush(); assert.equal(f.messages.length, 3);
    await page.context().clearCookies();
    const url = new URL(f.messages[0]!.message.actions![0]!.url);
    await page.goto(base + url.pathname + url.search + url.hash); await login("owner");
    await page.locator("#evidence-modal").waitFor();
    assert.match(await page.locator("#evidence-modal").innerText(), /派发通知页面验收/);
    const forbidden = await page.request.post(`${base}/api/v1/management/tasks/${task.id}/assignment-notifications/retry`, { data: { id: (await f.assignments.status(task.id)).history[0]!.id } });
    assert.equal(forbidden.status(), 403);
    const forbiddenPreview = await page.request.get(`${base}/api/v1/management/tasks/${task.id}/assignment-notifications/preview`);
    assert.equal(forbiddenPreview.status(), 403);
    assert.deepEqual(errors, []);
  } catch (error) { await page.screenshot({ path: ".artifacts/task-assignment-manual/failure.png" }); throw error; }
  finally { await browser.close(); remove(); removeRetry(); await app.dispose(); await f.delivery.close(); server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); }
});
