import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { it } from "node:test";
import { chromium } from "playwright-core";
import { THEMES } from "../../src/management-ui/themes.js";
import { PLATFORM_DEFINITIONS } from "../../src/release-testing/catalog.js";
import { ReleaseTestingService } from "../../src/release-testing/service.js";
import { prepareTaskStage } from "../helpers/release-testing-fixture.js";
import { flowActor, releaseFlowHttp } from "../helpers/release-flow-http.js";
import { fulfillFrontend } from "../helpers/frontend-route.js";

const executablePath = [chromium.executablePath(), "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "/usr/bin/chromium"].find(existsSync);
const captureScreenshots = process.env.TASK_LIST_SCREENSHOTS === "1";

it("preserves the compact task table, inline platform entries and existing actions across themes and widths", { skip: !executablePath, timeout: 60_000 }, async () => {
  const f = await releaseFlowHttp(), browser = await chromium.launch({ executablePath, headless: true });
  const page = await browser.newPage({ viewport: { width: 1920, height: 1200 }, reducedMotion: "reduce" });
  page.setDefaultTimeout(6000);
  const errors: string[] = []; page.on("pageerror", error => errors.push(error.message));
  try {
    const targets = PLATFORM_DEFINITIONS.filter(platform => ["android", "ios", "macos", "windows", "harmonyos", "server"].includes(platform.id))
      .map(platform => ({ id: `home-${platform.id}`, name: "Neewer Home", kind: platform.kind, platform: platform.id, enabled: true }));
    await f.repository.saveTargets(targets);
    const project = (await f.repository.listProjects()).find(project => project.id === f.project.id)!;
    await f.repository.saveProject({ ...project, targets: targets.map(target => target.id) });
    const two = await f.create(["home-android", "home-ios"], "Z2 Pro 闪光灯适配与安卓分机型兼容验证");
    const six = await f.create(targets.map(target => target.id), "NF01 Pro + NF04 Pro + NF03 控制页面改版：多平台连接、场景同步与异常恢复回归");
    const empty = await f.create([], "尚未配置适配平台的任务");
    const all = await f.create(targets.map(target => target.id), "六端统一回归测试");
    for (const progress of Object.values(six.targetProgress!)) { progress.currentProgress = "pre-release-running"; progress.progressPercent = 50; progress.progressStatus = "in-progress"; }
    six.targetProgress!["home-android"]!.progressStatus = "paused";
    six.targetProgress!["home-ios"]!.progressStatus = "blocked";
    for (const progress of Object.values(all.targetProgress!)) { progress.currentProgress = "test-ready"; progress.progressPercent = 0; }
    for (const [index, task] of [two, six, all, empty].entries()) {
      await f.repository.saveCandidate({ ...task, priority: index % 2 ? "P1" : "P0", sortOrder: index * 1024, updatedAt: "2026-11-30T08:00:00.000Z" });
    }
    const history = await f.create(undefined, "已上线任务与测试报告");
    await prepareTaskStage(new ReleaseTestingService(f.repository), history.id, { progress: "release-flow" });
    const report = await f.generate(history.id);
    const launched = await f.read(history.id);
    for (const progress of Object.values(launched.targetProgress!)) progress.releaseState = "launched";
    await f.repository.saveCandidate(launched);
    await page.route("**/*", async route => {
      if (new URL(route.request().url()).pathname === "/api/v1/auth/me") { const user = flowActor(); return route.fulfill({ json: { user, permissions: user.permissions, groups: [] } }); }
      if (!await fulfillFrontend(route)) await route.continue();
    });
    await page.goto(`${f.base}/management#tasks`, { waitUntil: "networkidle" });
    await page.getByRole("button", { name: "列表视图", exact: true }).click();
    const row = (id: string) => page.locator(`.task-list-row[data-task-id="${id}"]`);
    await row(six.id).waitFor();
    assert.equal(await page.locator(".task-list-head [role=columnheader]").count(), 6);
    assert.equal(await page.locator(".task-list-progress").count(), 0);
    assert.equal(await row(two.id).locator(".task-list-platforms button").count(), 2);
    assert.equal(await row(six.id).locator(".task-list-platforms button").count(), 6);
    assert.equal(await page.locator('.task-list [draggable="true"]').count(), 4, "only the project logo is draggable");
    assert.equal(await row(six.id).getAttribute("draggable"), null);

    await mkdir(".artifacts/task-list", { recursive: true });
    const geometry = () => page.locator(".task-list-row").evaluateAll(nodes => nodes.map(node => {
      const row = node.getBoundingClientRect();
      const cells = [...node.querySelectorAll(':scope > [role="cell"]')].map(cell => cell.getBoundingClientRect()).filter(cell => cell.width > 0);
      const overlaps = cells.some((a, i) => cells.slice(i + 1).some(b => a.left < b.right - 1 && a.right > b.left + 1 && a.top < b.bottom - 1 && a.bottom > b.top + 1));
      const outside = cells.some(cell => cell.left < row.left - 1 || cell.right > row.right + 1);
      const controls = [...node.querySelectorAll('.task-list-actions > button, .task-report-indicator-trigger')].map(element => element.getBoundingClientRect());
      const controlsOutside = controls.some(control => control.left < row.left || control.right > row.right || control.width < 32 || control.height < 32);
      const title = node.querySelector(".task-list-open strong")!;
      const titleSingleLine = getComputedStyle(title).whiteSpace === "nowrap";
      const inlinePlatforms = [...node.querySelectorAll(".task-list-platforms button")].every(button => {
        const icon = button.children[0]!.getBoundingClientRect(), text = button.children[1]!.getBoundingClientRect();
        return Math.abs(icon.top + icon.height / 2 - text.top - text.height / 2) < 1;
      });
      const header = document.querySelector(".task-list-head")!;
      const headers = [...header.children].map(cell => cell.getBoundingClientRect()).filter(cell => cell.width > 0);
      const columnsAligned = !header.getBoundingClientRect().height || headers.every((cell, index) => Math.abs(cell.left - cells[index]!.left) < 1);
      return { overlaps, outside, controlsOutside, titleSingleLine, inlinePlatforms, columnsAligned };

    }));
    for (const width of [1920, 1440, 1100, 768, 390, 320]) {
      await page.setViewportSize({ width, height: 1200 });
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, `${width}: no page overflow`);
      for (const value of await geometry()) assert.deepEqual(value, { overlaps: false, outside: false, controlsOutside: false, titleSingleLine: true, inlinePlatforms: true, columnsAligned: true }, `${width}: cells stay separate and readable`);
      if (captureScreenshots && [1920, 1440, 390].includes(width)) await page.locator(".project-workspace").screenshot({ path: `.artifacts/task-list/list-${width}.png` });
    }

    await page.setViewportSize({ width: 1920, height: 1200 });
    const baseline = await row(six.id).boundingBox();
    for (const theme of THEMES) {
      await page.locator(".platform-theme > button").click();
      await page.locator("#platform-themes").getByRole("button", { name: theme.name, exact: true }).click();
      assert.deepEqual(await row(six.id).boundingBox(), baseline, "theme changes preserve row geometry");
      if (captureScreenshots) await page.locator(".project-workspace").screenshot({ path: `.artifacts/task-list/list-${theme.id}.png` });
    }
    await row(two.id).locator(".task-list-open").click();
    await page.locator("#evidence-modal .detail-header").waitFor();
    assert.equal(await page.locator("#evidence-title").innerText(), two.title, "task title opens the correct task");
    await page.locator("#close-evidence").click();
    await row(two.id).locator('[data-platform-focus="home-android"]').click();
    await page.locator('.detail-execution-slot[data-detail-platform-context="home-android"]').waitFor();
    await page.locator("#close-evidence").click();
    const position = await row(six.id).boundingBox();
    await row(six.id).locator(".task-sort-handle").focus();
    await page.keyboard.press("Tab");
    assert.equal(await row(six.id).locator(".task-list-open").evaluate(node => document.activeElement === node), true);
    assert.equal(await row(six.id).locator(".task-list-open").evaluate(node => getComputedStyle(node).outlineStyle), "solid");
    await row(six.id).hover();
    assert.deepEqual(await row(six.id).boundingBox(), position, "focus and hover never move the row");
    await row(six.id).locator(".task-sort-handle").press("Alt+ArrowUp");
    await page.waitForFunction(id => document.querySelector(".task-list-row")?.getAttribute("data-task-id") === id, six.id);
    await page.getByRole("button", { name: "历史任务" }).click();
    await row(history.id).waitFor();
    assert.equal(await row(history.id).locator(".task-report-indicator-trigger").getAttribute("href"), `/api/v1/test-reports/${report.id}/page`);
    assert.equal(await row(history.id).locator(".task-list-actions > button").count(), 3, "report, archive, settings and delete all remain accessible");
    for (const width of [1920, 768, 390, 320]) {
      await page.setViewportSize({ width, height: 1200 });
      for (const value of await geometry()) assert.deepEqual(value, { overlaps: false, outside: false, controlsOutside: false, titleSingleLine: true, inlinePlatforms: true, columnsAligned: true }, `${width}: all actions fit together`);
    }
    assert.deepEqual(errors, []);
  } finally { await browser.close(); await f.close(); }
});
