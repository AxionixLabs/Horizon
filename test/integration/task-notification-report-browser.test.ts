import assert from "node:assert/strict";
import { existsSync, mkdirSync } from "node:fs";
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
import { createTestReportsModule } from "../../src/test-reports/module.js";
import { TestReportService } from "../../src/test-reports/service.js";
import { taskNotificationFixture } from "../helpers/task-notification-fixture.js";
import { prepareTaskStage } from "../helpers/release-testing-fixture.js";
import { listenForBrowser } from "../helpers/browser-server.js";

const executablePath = [chromium.executablePath(), "C:/Program Files/Google/Chrome/Application/chrome.exe", "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "/usr/bin/chromium"].find(existsSync);

it("opens the signed snapshot from the notification in a separate tab, preserving compact preview layout", { skip: !executablePath, timeout: 45_000 }, async () => {
  const f = await taskNotificationFixture();
  const security = new SecurityService(loadAuthConfig({ AUTH_BOOTSTRAP_USERNAME: "root", AUTH_BOOTSTRAP_PASSWORD: "test-password-123" }));
  const zentao = { baseUrl: "https://zentao.test/", bugs: async () => [] };
  const reports = new TestReportService(f.reports, f.repository, zentao);
  const app = createRelayApplication([createSecurityModule(security), createManagementUiModule(), createReleaseTestingModule(f.repository),
    createTaskNotificationModule(f.repository, f.notifications, f.config, f.reports),
    createTestReportsModule({ releaseRepository: f.repository, repository: f.reports, zentao })]).setAuthenticator(security);
  await app.initialize();
  const server = createRelayHttpServer({ notificationQueue: { driver: "inline" } }, app);
  const base = await listenForBrowser(server);
  f.config.publicUrl = `${base}/management`;
  const browser = await chromium.launch({ headless: true, executablePath });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.setDefaultTimeout(7000);
  mkdirSync(".artifacts/task-notifications", { recursive: true });
  try {
    await page.goto(`${base}/management?task=${f.task.id}#tasks`);
    await page.getByLabel("账号", { exact: true }).fill("root");
    await page.getByLabel("密码", { exact: true }).fill("test-password-123");
    await page.getByRole("button", { name: "登录", exact: true }).click();
    await page.locator("#preview-task-notification").click();
    await page.getByRole("button", { name: "发送通知 · 3 人", exact: true }).waitFor();
    assert.match(await page.getByLabel("通知正文", { exact: true }).inputValue(), /Android · 测试环境 · 已完成 100% → 可推进至预发环境/);
    assert.equal(await page.getByRole("link", { name: "查看测试报告", exact: true }).count(), 0);
    await page.screenshot({ path: ".artifacts/task-notifications/compact-ready-desktop.png" });
    const footer = await page.locator(".task-notification-footer").boundingBox();
    await prepareTaskStage(f.tasks, f.task.id, { progress: "release-flow" });
    const report = await reports.generate(f.task.id, undefined, undefined, { roles: ["member"], personnelUserId: "dd-owner" });
    const refresh = async () => {
      await page.getByRole("button", { name: "重新读取任务", exact: true }).click();
      await page.locator(".task-notification-note-actions button:first-child:enabled").waitFor();
    };
    await refresh();
    assert.match(await page.getByLabel("通知正文", { exact: true }).inputValue(), /报告准备/);
    assert.equal(await page.getByRole("link", { name: "查看测试报告", exact: true }).count(), 0);
    await reports.changeApplication(report.id, "submit", 0, { id: "owner", roles: ["member"], personnelUserId: "dd-owner" });
    await reports.sign(report.id, { id: "admin", roles: ["admin"] }, 1);
    await refresh();
    const link = page.getByRole("link", { name: "查看测试报告", exact: true });
    await link.waitFor();
    assert.equal(await link.getAttribute("href"), `${base}/api/v1/test-reports/${report.id}/page`);
    assert.equal(await link.count(), 1);
    assert.deepEqual(await page.locator(".task-notification-footer").boundingBox(), footer);
    await page.screenshot({ path: ".artifacts/task-notifications/signed-report-desktop.png" });
    const [reportPage] = await Promise.all([page.context().waitForEvent("page"), link.click()]);
    await reportPage.waitForLoadState("domcontentloaded");
    assert.equal(reportPage.url(), `${base}/api/v1/test-reports/${report.id}/page`);
    assert.equal(await reportPage.locator("body").getAttribute("data-report-id"), report.id);
    assert.equal(await reportPage.locator("#app-shell").count(), 0, "the report is a standalone document");
    assert.match(await reportPage.locator("body").innerText(), /已签发/);
    await reportPage.close();
    assert.equal(await page.locator("#task-notification-dialog").isVisible(), true);
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 844 });
      await link.scrollIntoViewIfNeeded();
      assert.equal(await page.locator(".task-notification-body").evaluate(element => element.scrollWidth > element.clientWidth + 1), false);
      const linkBox = await link.boundingBox(), footerBox = await page.locator(".task-notification-footer").boundingBox();
      assert(linkBox && footerBox && linkBox.y + linkBox.height <= footerBox.y && footerBox.y + footerBox.height <= 844);
      if (width === 390) await page.screenshot({ path: ".artifacts/task-notifications/signed-report-mobile.png" });
    }
    assert.equal(f.messages.length, 0, "opening the report does not send a notification");
  } finally {
    await browser.close(); server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await app.dispose(); await f.delivery.close();
  }
});
