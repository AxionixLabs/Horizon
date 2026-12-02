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

it("keeps recipient controls, anchored menus and footer actions stationary as the notification audience changes", { skip: !executablePath, timeout: 60_000 }, async () => {
  const f = await taskNotificationFixture();
  const now = new Date().toISOString();
  await f.repository.savePersonnel([...(await f.repository.listPersonnel()).map(person => ({ ...person, name: person.id === "owner" ? "主责" : person.id === "support" ? "支撑" : person.name })), ...Array.from({ length: 10 }, (_, index) => ({
    id: `extra-${index}`, name: index === 0 ? "跨平台兼容测试负责人较长姓名" : `测试人员${index}`, userId: `dd-extra-${index}`, enabled: true, createdAt: now, updatedAt: now,
  }))]);
  await f.tasks.updateCandidate(f.task.id, { owner: "主责", testSupports: ["支撑"], developers: ["研发"] });
  const security = new SecurityService(loadAuthConfig({ AUTH_BOOTSTRAP_USERNAME: "root", AUTH_BOOTSTRAP_PASSWORD: "test-password-123" }));
  const app = createRelayApplication([createSecurityModule(security), createManagementUiModule(), createReleaseTestingModule(f.repository), createTaskNotificationModule(f.repository, f.notifications, f.config, f.reports)]).setAuthenticator(security);
  await app.initialize();
  const server = createRelayHttpServer({ notificationQueue: { driver: "inline" } }, app);
  const base = await listenForBrowser(server);
  const browser = await chromium.launch({ headless: true, executablePath });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  page.setDefaultTimeout(7000);
  try {
    await page.goto(`${base}/management?task=${f.task.id}#tasks`);
    await page.getByLabel("账号", { exact: true }).fill("root");
    await page.getByLabel("密码", { exact: true }).fill("test-password-123");
    await page.getByRole("button", { name: "登录", exact: true }).click();
    await page.locator("#preview-task-notification").click();
    await page.getByRole("button", { name: "发送通知 · 3 人", exact: true }).waitFor();
    const picker = page.locator("#task-notification-people-select");
    assert.deepEqual(await picker.locator(".select-selected-tag > span").allTextContents(), ["主责", "支撑", "研发"]);
    const trigger = picker.locator(".custom-select-trigger");
    const popup = picker.locator(".select-popover");
    const clear = picker.locator("[data-personnel-clear]");
    const geometry = () => page.evaluate(() => [
      "#task-notification-people-select .select-tag-control", "#task-notification-people-select .custom-select-trigger",
      ".task-notification-note-actions", ".task-notification-footer", ".task-notification-footer > div > button:first-child", ".task-notification-footer .primary",
    ].map(selector => {
      const element = document.querySelector<HTMLElement>(selector)!;
      const { x, y, width, height } = element.getBoundingClientRect();
      return { selector, x, y, width, height };
    }));
    for (const width of [1440, 390, 320]) {
      await page.setViewportSize({ width, height: 1000 });
      await trigger.click();
      if (await clear.isEnabled()) await clear.click();
      const baseline = await geometry(), popupBounds = await popup.boundingBox();
      const stable = async (state: string) => {
        assert.deepEqual(await geometry(), baseline, `${state}: controls stay stationary at ${width}px`);
        assert.deepEqual(await popup.boundingBox(), popupBounds, `${state}: dropdown stays anchored at ${width}px`);
        assert.equal(await page.locator(".task-notification-body").evaluate(element => element.scrollWidth > element.clientWidth + 1), false);
        assert.equal(await page.locator(".task-notification-footer > div").evaluate(element => element.scrollWidth > element.clientWidth + 1), false);
        assert.equal(await page.locator(".task-notification-footer .primary").evaluate(element => element.scrollWidth > element.clientWidth + 1), false);
      };
      for (let index = 0; index < 10; index++) {
        await picker.locator(`[role=option][data-value="extra-${index}"]`).click();
        await stable(`${index + 1} recipients`);
      }
      assert.equal(await picker.locator(".select-selected-tag").count(), 10);
      assert.equal(await picker.locator(".select-selected-tags").evaluate(element => element.scrollWidth > element.clientWidth), true, "overflowing names remain scrollable inside the control");
      await picker.getByRole("option", { name: /^@所有人/ }).click();
      await stable("everyone");
      assert.equal(await picker.locator(".select-selected-tag").count(), 1);
      await picker.locator('[role=option][data-value="related"]').click();
      await stable("switch back to one recipient");
      await page.keyboard.press("Escape");
      await picker.getByRole("button", { name: "移除研发", exact: true }).focus();
      await page.keyboard.press("Enter");
      assert.deepEqual(await geometry(), baseline, `removing the last recipient stays stationary at ${width}px`);
      assert.equal(await trigger.evaluate(element => element === document.activeElement), true);
      assert.equal(await page.getByRole("button", { name: "发送通知", exact: true }).isEnabled(), true);
    }
    await page.getByRole("button", { name: "关闭通知预览", exact: true }).click();
    const candidate = (await f.repository.findCandidate(f.task.id))!;
    candidate.targetProgress!.android!.currentProgress = "to-submit";
    candidate.targetProgress!.ios!.currentProgress = "release-flow";
    candidate.targetProgress!.ios!.releaseState = "launched";
    await f.repository.saveCandidate(candidate);
    for (let index = 0; index < 2; index++) {
      await page.locator("#preview-task-notification").click();
      await page.getByRole("button", { name: "发送通知 · 3 人", exact: true }).waitFor();
      assert.equal(await page.getByRole("group", { name: "通知平台", exact: true }).count(), 0);
      assert.match(await page.getByLabel("通知正文", { exact: true }).inputValue(), /Android · 待提测[\s\S]*iOS · 已上线/);
      assert.equal(await page.getByRole("button", { name: "发送通知 · 3 人", exact: true }).isEnabled(), true);
      await page.getByLabel("通知正文", { exact: true }).fill("本次只通知 Android 的提测安排");
      await page.getByRole("button", { name: "重新读取任务", exact: true }).click();
      await page.locator(".task-notification-note-actions button:first-child:enabled").waitFor();
      assert.equal(await page.getByLabel("通知正文", { exact: true }).inputValue(), "本次只通知 Android 的提测安排", "refresh preserves manually narrowed content");
      assert.equal(await page.getByRole("button", { name: "发送通知 · 3 人", exact: true }).isEnabled(), true);
      await page.getByRole("button", { name: "恢复模板", exact: true }).click();
      assert.match(await page.getByLabel("通知正文", { exact: true }).inputValue(), /Android · 待提测[\s\S]*iOS · 已上线/);
      await page.getByRole("button", { name: "关闭通知预览", exact: true }).click();
    }
    assert.equal(f.messages.length, 0, "layout checks never send notifications");
  } finally {
    await browser.close(); server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await app.dispose(); await f.delivery.close();
  }
});
