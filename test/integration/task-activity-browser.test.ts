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
import { assignmentFixture } from "../helpers/assignment-fixture.js";
import { prepareTaskStage } from "../helpers/release-testing-fixture.js";
import { listenForBrowser } from "../helpers/browser-server.js";

const executablePath = [chromium.executablePath(), "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "/usr/bin/chromium"].find(existsSync);
it("shows saved progress and reassignment history with readable expanded reasons and a stable footer", { skip: !executablePath, timeout: 60000 }, async () => {
  const f = await assignmentFixture(), task = await f.create(f.appProject.id, "owner", false);
  await prepareTaskStage(f.tasks, task.id, { progress: "test-running" });
  const security = new SecurityService(loadAuthConfig({ AUTH_BOOTSTRAP_USERNAME: "root", AUTH_BOOTSTRAP_PASSWORD: "test-password-123" }));
  const app = createRelayApplication([createSecurityModule(security), createManagementUiModule(), createReleaseTestingModule(f.repository),
    createAssignmentNotificationModule(f.repository, f.notifications, { enabled: false })]).setAuthenticator(security);
  await app.initialize();
  const server = createRelayHttpServer({ notificationQueue: { driver: "inline" } }, app), base = await listenForBrowser(server);
  const browser = await chromium.launch({ executablePath, headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, reducedMotion: "reduce" }); page.setDefaultTimeout(8000);
  const errors: string[] = []; page.on("pageerror", error => errors.push(error.message));
  mkdirSync(".artifacts/task-activity", { recursive: true });
  const save = async () => {
    const [response] = await Promise.all([page.waitForResponse(response => response.request().method() === "PATCH" && response.url().endsWith(`/tasks/${task.id}`)), page.locator("#save-state").click()]);
    assert.equal(response.status(), 200, await response.text());
    await page.waitForFunction(() => document.querySelector<HTMLButtonElement>("#save-state")?.disabled === true);
  };
  try {
    await page.goto(`${base}/management?task=${task.id}#tasks`);
    await page.getByLabel("账号", { exact: true }).fill("root"); await page.getByLabel("密码", { exact: true }).fill("test-password-123");
    await page.getByRole("button", { name: "登录", exact: true }).click(); await page.locator("#evidence-modal").waitFor();
    await page.getByRole("spinbutton", { name: "进度比例" }).fill("40"); await save();
    await page.locator("#task-progress-status-select > button").click(); await page.locator('#task-progress-status-options [data-value="paused"]').click();
    const reason = "设备尚未到位，等待供应链确认借用安排。".repeat(12);
    await page.locator("#task-blockers").fill(reason); await save();
    await page.locator("#detail-owner-select > button").click(); await page.locator('#detail-owner-options [data-value="next"]').click(); await save();
    assert.equal(await page.locator("#task-blockers").inputValue(), reason, "reassignment preserves the paused reason");
    await page.locator("#detail-records-tab").click();
    const timeline = page.locator(".task-evidence-timeline");
    assert.equal(await timeline.locator("strong").first().innerText(), "更换主责");
    assert.match(await timeline.innerText(), /肖强 → 张三/); assert.match(await timeline.innerText(), /0% → 40%/);
    assert.match(await timeline.innerText(), /root · Android · 测试环境/);
    const paused = timeline.locator("details").filter({ has: page.getByText("暂停任务", { exact: true }) });
    for (const width of [1440, 768, 390, 320]) {
      await page.setViewportSize({ width, height: 1000 });
      if (await paused.getAttribute("open") !== null) await paused.locator("summary").click();
      assert((await paused.locator("summary").boundingBox())!.height <= 80, "collapsed history stays compact even on narrow screens");
      if (width === 1440 || width === 390) await page.locator("#evidence-modal").screenshot({ path: `.artifacts/task-activity/compact-${width}.png` });
      const footer = await page.locator(".detail-footer").boundingBox();
      await paused.locator("summary").click();
      assert.equal(await paused.locator(".task-evidence-change").filter({ has: page.getByRole("heading", { name: "暂停原因", exact: true }) }).locator("p").last().innerText(), reason);
      assert.deepEqual(await page.locator(".detail-footer").boundingBox(), footer, "expanding only scrolls inside the record panel");
      assert(await page.locator("#detail-record-panel .detail-page-scroll").evaluate(node => node.scrollWidth <= node.clientWidth));
      await page.locator("#evidence-modal").screenshot({ path: `.artifacts/task-activity/timeline-${width}.png` });
    }
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.locator('#detail-record-panel [data-detail-platform="ios"]').click();
    assert.match(await timeline.innerText(), /更换主责/); assert.doesNotMatch(await timeline.innerText(), /暂停任务|0% → 40%/);
    await page.goto(`${base}/management?task=${task.id}#tasks`); await page.locator("#evidence-modal").waitFor(); await page.locator("#detail-records-tab").click();
    assert.match(await timeline.innerText(), /更换主责|肖强 → 张三/);
    assert.equal(f.messages.length, 0); assert.deepEqual(errors, []);
  } catch (error) { await page.screenshot({ path: ".artifacts/task-activity/failure.png" }); throw error; }
  finally { await browser.close(); await app.dispose(); await f.delivery.close(); server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); }
});
