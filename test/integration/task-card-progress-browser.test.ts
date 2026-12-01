import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { it } from "node:test";
import { chromium } from "playwright-core";
import type { WorkflowProgress } from "../../src/release-testing/types.js";
import { flowActor, flowTargets, releaseFlowHttp } from "../helpers/release-flow-http.js";
import { fulfillFrontend } from "../helpers/frontend-route.js";

const executablePath = [chromium.executablePath(), "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "/usr/bin/chromium"].find(existsSync);

it("averages five platforms without stage-reset regression and keeps the card footer on one line", { skip: !executablePath, timeout: 45_000 }, async () => {
  const f = await releaseFlowHttp();
  const ids = [...flowTargets, "home-windows", "home-macos"];
  await f.repository.saveTargets([...(await f.repository.listTargets()), ...(["windows", "macos"] as const).map(platform => ({ id: `home-${platform}`, name: "Neewer Home", kind: "pc" as const, platform, enabled: true }))]);
  const project = (await f.repository.listProjects()).find(value => value.id === f.project.id)!;
  await f.repository.saveProject({ ...project, targets: ids });
  const task = await f.create(ids, "五端独立推进与累计测试进度"), empty = await f.create([], "暂无适配平台");
  const values: [WorkflowProgress, number][] = [["test-running", 100], ["pre-release-running", 60], ["install-running", 40], ["test-ready", 0], ["release-flow", 0]];
  for (const [index, id] of ids.entries()) {
    const progress = task.targetProgress![id]!;
    [progress.currentProgress, progress.progressPercent] = values[index]!;
    progress.progressStatus = progress.progressPercent === 100 ? "completed" : "in-progress";
    if (progress.currentProgress === "release-flow") progress.releaseState = "pending-release";
  }
  await f.repository.saveCandidate(task);
  const browser = await chromium.launch({ executablePath, headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, reducedMotion: "reduce" });
  page.setDefaultTimeout(8000);
  const errors: string[] = []; page.on("pageerror", error => errors.push(error.message));
  try {
    await page.route("**/*", async route => {
      if (new URL(route.request().url()).pathname === "/api/v1/auth/me") { const user = flowActor(); return route.fulfill({ json: { user, permissions: user.permissions, groups: [] } }); }
      if (!await fulfillFrontend(route)) await route.continue();
    });
    await page.goto(`${f.base}/management#tasks`, { waitUntil: "networkidle" });
    const card = page.locator(`.task-card[data-task-id="${task.id}"]`), bar = card.getByRole("progressbar", { name: "整体测试进度" });
    await bar.waitFor();
    assert.equal(await bar.getAttribute("aria-valuenow"), "53");
    assert.equal(await bar.innerText(), "53%", "the footer has no visible text label");
    assert.equal(await card.locator(".platform-chip-bar").count(), 3, "ready and release platforms have no progress bar");
    assert.equal(await page.locator(`[data-task-id="${empty.id}"] .task-card-progress-value`).innerText(), "0%");

    await page.locator('[data-platform-filter="ios"]').click();
    await page.waitForFunction(() => document.querySelectorAll(".task-platform-chip").length === 1);
    assert.equal(await bar.getAttribute("aria-valuenow"), "53", "filtering to one platform must still average all five");
    await page.locator('[data-platform-filter="all"]').click();
    await page.waitForFunction(() => document.querySelectorAll(".task-platform-chip").length === 5);
    await page.mouse.move(0, 0);
    const beforeAdvance = await card.boundingBox();
    await f.advance(task.id, 200, "root", ids[0]);
    await page.locator("#refresh").click();
    await page.waitForFunction(id => document.querySelector(`[data-platform-focus="${id}"] .platform-chip-copy small`)?.textContent === "预发环境", ids[0]);
    await page.mouse.move(0, 0);
    assert.equal(await bar.getAttribute("aria-valuenow"), "53", "resetting a new testing stage to 0% must not lower the accumulated result");
    assert.deepEqual(await card.boundingBox(), beforeAdvance, "progress updates do not resize the card");
    if (await page.getByRole("button", { name: "关闭提示", exact: true }).isVisible()) await page.getByRole("button", { name: "关闭提示", exact: true }).click();

    await mkdir(".artifacts/task-card-progress", { recursive: true });
    for (const width of [1440, 768, 390, 320]) {
      await page.setViewportSize({ width, height: 1000 });
      const geometry = await bar.evaluate(node => {
        const row = node.getBoundingClientRect(), track = node.querySelector(".task-card-progress-track")!.getBoundingClientRect(), number = node.querySelector(".task-card-progress-value")!.getBoundingClientRect();
        return { overflow: node.scrollWidth > node.clientWidth, fits: track.left >= row.left && number.right <= row.right && track.right < number.left, aligned: Math.abs(track.top + track.height / 2 - number.top - number.height / 2) < 1, width: track.width };
      });
      assert.equal(geometry.overflow, false); assert.equal(geometry.fits, true); assert.equal(geometry.aligned, true); assert.ok(geometry.width > 60);
      assert.equal(await card.evaluate(node => node.scrollWidth > node.clientWidth), false);
      await card.screenshot({ path: `.artifacts/task-card-progress/card-${width}.png` });
    }

    const complete = await f.read(task.id);
    for (const progress of Object.values(complete.targetProgress!)) { progress.currentProgress = "release-flow"; progress.releaseState = "pending-release"; progress.progressPercent = 0; progress.progressStatus = "in-progress"; }
    await f.repository.saveCandidate(complete);
    await page.locator("#refresh").click();
    await page.waitForFunction(id => document.querySelector(`[data-task-id="${id}"] .task-card-progress`)?.getAttribute("aria-valuenow") === "100", task.id);
    assert.equal(await card.locator(".platform-chip-bar").count(), 0, "testing complete: hide platform bars during release, retain 100% in the footer");
    assert.equal(await bar.innerText(), "100%");
    assert.equal(await bar.evaluate(node => node.scrollWidth > node.clientWidth), false);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); await f.close(); }
});
