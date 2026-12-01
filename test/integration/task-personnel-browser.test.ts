import assert from "node:assert/strict";
import { existsSync, mkdirSync } from "node:fs";
import { it } from "node:test";
import { chromium, type Page } from "playwright-core";
import { createRelayApplication } from "../../src/application.js";
import { createRelayHttpServer } from "../../src/server.js";
import { createManagementUiModule } from "../../src/management-ui/module.js";
import { createReleaseTestingModule } from "../../src/release-testing/module.js";
import { createTaskNotificationModule } from "../../src/release-testing/notification-module.js";
import { createTestReportsModule } from "../../src/test-reports/module.js";
import { createSecurityModule } from "../../src/security/module.js";
import { SecurityService } from "../../src/security/service.js";
import { loadAuthConfig } from "../../src/security/auth-config.js";
import { newAuthUser } from "../../src/security/repository.js";
import { hashPassword } from "../../src/security/password.js";
import { taskNotificationFixture } from "../helpers/task-notification-fixture.js";
import { listenForBrowser } from "../helpers/browser-server.js";

const executablePath = [chromium.executablePath(), "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "/usr/bin/chromium"].find(existsSync);
async function login(page: Page, username: string) {
  await page.getByLabel("账号", { exact: true }).fill(username);
  await page.getByLabel("密码", { exact: true }).fill("test-password-123");
  await page.getByRole("button", { name: "登录", exact: true }).click();
  await page.locator("#app-shell").waitFor();
}

it("edits task people only in the administrator overview and keeps pickers and footer stable across selection counts and widths", { skip: !executablePath, timeout: 90_000 }, async () => {
  const f = await taskNotificationFixture();
  const now = new Date().toISOString();
  const extra = ["林泽", "陈晨", "蒋芊", "丁伟柳", "张三", "李四", "王五", "跨平台质量保障负责人"].map((name, i) => ({ id: `extra-${i}`, userId: `dd-extra-${i}`, name, department: "智能信息化部 / App 组", position: "软件工程师", enabled: true, createdAt: now, updatedAt: now }));
  await f.repository.savePersonnel([...await f.repository.listPersonnel(), ...extra]);
  const security = new SecurityService(loadAuthConfig({ AUTH_BOOTSTRAP_USERNAME: "root", AUTH_BOOTSTRAP_PASSWORD: "test-password-123" }), undefined, () => f.repository.listPersonnel());
  const app = createRelayApplication([createSecurityModule(security), createManagementUiModule(), createReleaseTestingModule(f.repository), createTaskNotificationModule(f.repository, f.notifications, f.config, f.reports), createTestReportsModule({ releaseRepository: f.repository })]).setAuthenticator(security);
  await app.initialize();
  for (const [username, personnelUserId] of [["previous", "dd-owner"], ["current", "dd-extra-0"]]) await security.repository.saveUser(newAuthUser({ username: username!, displayName: username!, personnelUserId, passwordHash: hashPassword("test-password-123"), roles: ["member"], active: true }));
  const server = createRelayHttpServer({ notificationQueue: { driver: "inline" } }, app);
  const base = await listenForBrowser(server);
  const browser = await chromium.launch({ executablePath, headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, reducedMotion: "reduce" }); page.setDefaultTimeout(8000);
  const errors: string[] = []; page.on("pageerror", error => errors.push(error.message));
  const open = async () => { await page.goto(`${base}/management?task=${f.task.id}#tasks`); await page.locator("#evidence-modal").waitFor(); };
  const save = async () => {
    const [response] = await Promise.all([page.waitForResponse(r => r.request().method() === "PATCH" && r.url().endsWith(`/tasks/${f.task.id}`)), page.locator("#save-state").click()]);
    assert.equal(response.status(), 200);
    await page.waitForFunction(() => document.querySelector("#detail-feedback")?.textContent?.endsWith("任务状态已保存"));
  };
  const bounds = () => page.locator(".detail-people-editor, .detail-people-editor .react-select > .custom-select-trigger, .detail-people-editor .select-tag-control, .detail-footer").evaluateAll(nodes => nodes.map(node => {
    const box = node.getBoundingClientRect(); return { x: box.x, y: box.y, width: box.width, height: box.height, right: box.right };
  }));
  try {
    await page.goto(base + "/management#tasks"); await login(page, "root"); await open();
    await page.locator("#detail-owner-select > button").click();
    await page.getByRole("searchbox", { name: "搜索任务主责" }).fill("linz");
    await page.locator('#detail-owner-options [data-value="extra-0"]').click();
    assert.equal(await page.locator("#detail-owner").inputValue(), "extra-0");
    mkdirSync(".artifacts/task-people", { recursive: true });
    for (const width of [1440, 768, 390, 320]) {
      await page.setViewportSize({ width, height: 1000 });
      await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
      await page.locator(".detail-page:not([hidden]) .detail-page-scroll").evaluate(node => { node.scrollTop = 0; });
      await page.locator(".detail-people-editor").scrollIntoViewIfNeeded();
      const before = await bounds();
      const triggers = before.slice(1, 4);
      await page.screenshot({ path: `.artifacts/task-people/bounds-${width}.png` });
      assert(triggers.every(box => box.height === 40 && box.x >= 0 && box.right <= width), JSON.stringify({ width, before }));
      assert(Math.max(...triggers.map(box => box.width)) - Math.min(...triggers.map(box => box.width)) < 1);
      if (width >= 768) assert(triggers.every(box => box.y === triggers[0]!.y));
      else assert(triggers[0]!.y < triggers[1]!.y && triggers[1]!.y < triggers[2]!.y);
      await page.locator("#detail-supports-select .custom-select-trigger").click();
      const menu = page.locator("#detail-supports-select .select-popover");
      await menu.locator("[data-personnel-clear]").click();
      for (const person of extra) await page.locator(`#detail-supports-options [data-value="${person.id}"]`).click();
      assert.deepEqual(await bounds(), before, "opening and changing a multi-select cannot move the card or footer");
      const menuBox = await menu.boundingBox(); assert(menuBox && menuBox.x >= 0 && menuBox.x + menuBox.width <= width && menuBox.y >= 0 && menuBox.y + menuBox.height <= 1000);
      if (width === 1440 || width === 390) await page.screenshot({ path: `.artifacts/task-people/picker-${width}.png` });
      await menu.locator("[data-personnel-done]").click();
      await menu.waitFor({ state: "hidden" });
      assert.deepEqual(await bounds(), before, "closing the picker must preserve the layout");
      if (width === 1440 || width === 390) await page.screenshot({ path: `.artifacts/task-people/overview-${width}.png` });
    }
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.locator("#detail-related-select .custom-select-trigger").click();
    await page.locator("#detail-related-select [data-personnel-clear]").click();
    await page.locator('#detail-related-options [data-value="extra-7"]').click();
    await page.locator("#detail-related-select [data-personnel-done]").click();
    await save();
    const stored = (await f.repository.findCandidate(f.task.id))!;
    assert.deepEqual(stored.assignees, { ownerId: "extra-0", supportIds: extra.map(person => person.id), relatedIds: ["extra-7"] });
    await page.reload(); await page.locator(`[data-task-open="${f.task.id}"]`).click(); await page.locator("#evidence-modal").waitFor();
    assert.equal(await page.locator("#detail-owner").inputValue(), "extra-0");
    assert.deepEqual(JSON.parse(await page.locator("#detail-supports").inputValue()), extra.map(person => person.id));
    await page.locator("#detail-owner-select > button").click();
    await page.locator("#detail-owner-select [data-personnel-clear]").click();
    await page.locator("#detail-owner-select [data-personnel-done]").click();
    await save();
    const unassigned = (await f.repository.findCandidate(f.task.id))!;
    assert.equal(unassigned.assignees!.ownerId, "");
    assert.equal(unassigned.owner, "");
    assert.deepEqual(unassigned.assignees!.supportIds, stored.assignees!.supportIds);
    assert.deepEqual(unassigned.targetProgress, stored.targetProgress);
    await page.locator("#detail-owner-select > button").click();
    await page.locator('#detail-owner-options [data-value="extra-0"]').click();
    await save();
    await page.reload(); await page.locator(`[data-task-open="${f.task.id}"]`).waitFor();
    for (const [username, canEdit] of [["previous", false], ["current", true]] as const) {
      await page.getByRole("button", { name: /^账号菜单：/ }).click(); await page.getByRole("menuitem", { name: "退出登录" }).click();
      await login(page, username); await open();
      assert.equal(await page.locator(".detail-people-editor").count(), 0);
      assert.match(await page.locator("#detail-people").innerText(), /林泽/);
      assert.equal(await page.locator("[data-detail-target]").count(), 0);
      await page.locator("#preview-task-notification").click();
      await page.locator("#task-notification-dialog").waitFor();
      await page.getByLabel("通知正文", { exact: true }).waitFor();
      const send = page.locator(".task-notification-footer button").filter({ hasText: "发送通知" });
      await send.waitFor(); assert.equal(await send.isEnabled(), canEdit);
      assert.equal(await page.getByLabel("通知正文", { exact: true }).getAttribute("readonly") !== null, !canEdit);
      await page.getByRole("button", { name: "关闭通知预览", exact: true }).click();
      await page.locator('[data-detail-platform="android"]').click();
      assert.equal(await page.locator("#preview-task-notification").count(), 1);
      assert.equal(await page.locator("#task-progress-status-select > button").isEnabled(), canEdit);
      assert.equal(await page.locator("#advance-stage").isEnabled(), canEdit);
      await page.locator(".detail-close").click();
    }
    assert.deepEqual(errors, []); assert.equal(f.messages.length, 0);
  } finally { await browser.close(); server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); await app.dispose(); await f.delivery.close(); }
});
