import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { it } from "node:test";
import { chromium } from "playwright-core";
import { flowActor, flowTargets, releaseFlowHttp } from "../helpers/release-flow-http.js";
import { fulfillFrontend } from "../helpers/frontend-route.js";

const executablePath = [chromium.executablePath(), "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "/usr/bin/chromium"].find(existsSync);

async function fixture(reducedMotion: "reduce" | "no-preference") {
  const f = await releaseFlowHttp();
  const task = await f.create(flowTargets, "跨平台注意事项");
  for (const [index, id] of flowTargets.entries()) {
    const progress = task.targetProgress![id]!;
    progress.currentProgress = "test-running";
    progress.progressStatus = (["blocked", "paused", "completed"] as const)[index]!;
    progress.progressPercent = index === 2 ? 100 : 40;
    progress.blockers = index === 2 ? [] : [index === 0 ? "待修复连接问题" : "等待测试设备"];
  }
  await f.repository.saveCandidate(task);
  const normal = await f.create([], "普通事项");
  for (let index = 0; index < 25; index++) await f.repository.saveCandidate({ ...normal, id: `ordinary-${index}`, sortOrder: 100_000 + index });
  const browser = await chromium.launch({ executablePath, headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, reducedMotion });
  page.setDefaultTimeout(6000);
  await page.route("**/*", async route => {
    if (new URL(route.request().url()).pathname === "/api/v1/auth/me") { const user = flowActor(); return route.fulfill({ json: { user, permissions: user.permissions, groups: [] } }); }
    if (!await fulfillFrontend(route)) await route.continue();
  });
  await page.goto(`${f.base}/management#tasks`, { waitUntil: "networkidle" });
  const trigger = page.locator(".attention-trigger");
  const animations = () => trigger.evaluate(element => element.getAnimations({ subtree: true }).length);
  const refresh = async () => {
    const response = page.waitForResponse(value => new URL(value.url()).pathname === "/api/v1/management/board" && new URL(value.url()).searchParams.get("view") !== "attention");
    await page.locator("#refresh").evaluate(element => (element as HTMLButtonElement).click());
    await response;
    await page.locator('#execution[aria-busy="false"]').waitFor();
  };
  const viewQueue = async () => {
    await trigger.click();
    await page.getByRole("dialog", { name: "注意队列", exact: true }).waitFor();
    assert.equal(await animations(), 0, "viewing stops the trigger animation");
    await page.keyboard.press("Escape");
    assert.equal(await animations(), 0, "closing keeps the reminder acknowledged");
  };
  return { ...f, task, page, trigger, refresh, animations, viewQueue, async close() { await browser.close(); await f.close(); } };
}

it("animates nonempty attention queues until viewed and rearms only for increases in the same scope", { skip: !executablePath, timeout: 45_000 }, async () => {
  const f = await fixture("no-preference");
  const { page, trigger } = f;
  try {
    assert.equal(await trigger.locator("small").innerText(), "1", "a task with all three signals is counted once");
    assert.equal(await trigger.getAttribute("data-attention"), "blocked");
    assert.match(await trigger.getAttribute("title") ?? "", /共 1 项任务，待修复 1 项，已暂停 1 项，待推进 1 项/);
    assert.equal(await f.animations(), 3, "an initially nonempty queue highlights its three lines");
    const timing = await trigger.locator(".attention-queue-icon > path").evaluateAll(paths => paths.map(path => {
      const animation = path.getAnimations()[0]!;
      const { duration, delay } = animation.effect!.getTiming();
      return { duration, delay };
    }));
    assert.deepEqual(timing, [{ duration: 9000, delay: 0 }, { duration: 9000, delay: 180 }, { duration: 9000, delay: 360 }]);
    await f.viewQueue();
    assert.equal(await trigger.locator("small").innerText(), "1", "viewing never clears business counts");
    await f.refresh();
    assert.equal(await f.animations(), 0, "unchanged refresh does not rearm the reminder");
    await f.repository.saveCandidate({ ...f.task, id: "new-attention", title: "新增事项" });
    await f.refresh();
    await page.waitForFunction(() => document.querySelector(".attention-trigger small")?.textContent === "2");
    assert.equal(await f.animations(), 3, "an increase in the same scope rearms the reminder");
    await f.viewQueue();
    await page.getByRole("button", { name: "下一页任务", exact: true }).click();
    await page.waitForFunction(() => document.querySelector<HTMLInputElement>('[aria-label="任务页码"]')?.value === "2");
    assert.equal(await f.animations(), 0);
    await page.getByRole("button", { name: "列表视图", exact: true }).click();
    await page.locator(".task-list-row").first().waitFor();
    assert.equal(await f.animations(), 0, "paging and layout changes do not rearm the reminder");
    await page.getByRole("searchbox", { name: "搜索任务" }).fill(f.task.id);
    await page.getByRole("button", { name: "搜索任务", exact: true }).click();
    await page.waitForFunction(() => document.querySelector(".attention-trigger small")?.textContent === "1");
    await page.getByRole("button", { name: "清除筛选", exact: true }).click();
    await page.waitForFunction(() => document.querySelector(".attention-trigger small")?.textContent === "2");
    assert.equal(await f.animations(), 0, "a larger count from another filter is not a new event");
    await f.repository.saveCandidate({ ...f.task, id: "newer-attention" }); await f.refresh();
    await page.waitForFunction(() => document.querySelector(".attention-trigger small")?.textContent === "3");
    assert.equal(await f.animations(), 3);
    await page.getByRole("searchbox", { name: "搜索任务" }).fill(f.task.id);
    await page.getByRole("button", { name: "搜索任务", exact: true }).click();
    await page.waitForFunction(() => document.querySelector(".attention-trigger small")?.textContent === "1");
    assert.equal(await f.animations(), 0, "changing the scope stops a running reminder");
    await page.getByRole("button", { name: "清除筛选", exact: true }).click();
    await page.waitForFunction(() => document.querySelector(".attention-trigger small")?.textContent === "3");
    for (const id of [f.task.id, "new-attention", "newer-attention"]) await f.repository.deleteCandidate(id);
    await f.refresh();
    await page.waitForFunction(() => document.querySelector(".attention-trigger small")?.textContent === "0");
    assert.equal(await trigger.getAttribute("data-attention"), "idle");
    assert.equal(await f.animations(), 0);
    const paused = structuredClone(f.task);
    for (const progress of Object.values(paused.targetProgress!)) { progress.progressStatus = "paused"; progress.blockers = ["等待恢复"]; }
    await f.repository.saveCandidate(paused); await f.refresh();
    await page.waitForFunction(() => document.querySelector(".attention-trigger")?.getAttribute("data-attention") === "paused");
    assert.equal(await f.animations(), 3);
    await page.emulateMedia({ reducedMotion: "reduce" });
    assert.equal(await f.animations(), 0, "reduced motion applies even while a reminder is running");
    assert.deepEqual(await trigger.locator("svg path").evaluateAll(paths => paths.map(path => getComputedStyle(path).opacity)), ["1", "1", "1"]);
    await page.emulateMedia({ reducedMotion: "no-preference" });
    assert.equal(await f.animations(), 3);
    await f.viewQueue();
    for (const progress of Object.values(paused.targetProgress!)) { progress.progressStatus = "completed"; progress.progressPercent = 100; progress.blockers = []; }
    await f.repository.saveCandidate(paused); await f.refresh();
    await page.waitForFunction(() => document.querySelector(".attention-trigger")?.getAttribute("data-attention") === "ready");
    assert.equal(await f.animations(), 0, "status changes update the color without inventing new tasks");
  } finally { await f.close(); }
});

it("keeps reminder geometry fixed across counts, themes and narrow layouts", { skip: !executablePath, timeout: 30_000 }, async () => {
  const f = await fixture("reduce");
  const { page, trigger } = f;
  try {
    const geometry = () => trigger.evaluate(element => [element, ...element.children].map(node => {
      const { x, y, width, height } = node.getBoundingClientRect(); return { x, y, width, height };
    }));
    const original = await geometry();
    for (let index = 1; index < 100; index++) await f.repository.saveCandidate({ ...f.task, id: `reminder-${index}` });
    await f.refresh();
    await page.waitForFunction(() => document.querySelector(".attention-trigger small")?.textContent === "99+");
    assert.match(await trigger.getAttribute("aria-label") ?? "", /共 100 项任务/);
    assert.deepEqual(await geometry(), original, "a larger badge never moves the icon or text");
    assert.equal(await f.animations(), 0);
    await mkdir(".artifacts/task-attention-reminder", { recursive: true });
    for (const theme of ["blueprint", "paper", "ocean", "amber"]) {
      await page.evaluate(value => { document.documentElement.dataset.theme = value; }, theme);
      for (const width of [1440, 390, 320]) {
        await page.setViewportSize({ width, height: 1000 });
        assert.deepEqual(await trigger.evaluate(element => ({ width: element.getBoundingClientRect().width, height: element.getBoundingClientRect().height, overflow: element.scrollWidth > element.clientWidth })), { width: 128, height: 32, overflow: false });
        assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
        await trigger.screenshot({ path: `.artifacts/task-attention-reminder/${theme}-${width}.png` });
      }
    }
  } finally { await f.close(); }
});
