import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { it } from "node:test";
import { chromium } from "playwright-core";
import { flowActor, releaseFlowHttp } from "../helpers/release-flow-http.js";
import { fulfillFrontend } from "../helpers/frontend-route.js";

const executablePath = [chromium.executablePath(), "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "/usr/bin/chromium"].find(existsSync);

it("keeps actionable reminders visible after viewing, stable in size and scoped to current filters", { skip: !executablePath, timeout: 60_000 }, async () => {
  const f = await releaseFlowHttp(), browser = await chromium.launch({ executablePath, headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, reducedMotion: "reduce" });
  page.setDefaultTimeout(6000);
  const errors: string[] = []; page.on("pageerror", error => errors.push(error.message));
  try {
    const template = await f.create([], "普通任务");
    for (let index = 0; index < 100; index++) await f.repository.saveCandidate({ ...template, id: `pending-${index}`, sortOrder: 100_000 + index });
    await page.route("**/*", async route => {
      if (new URL(route.request().url()).pathname === "/api/v1/auth/me") { const user = flowActor(); return route.fulfill({ json: { user, permissions: user.permissions, groups: [] } }); }
      if (!await fulfillFrontend(route)) await route.continue();
    });
    await page.goto(`${f.base}/management#tasks`, { waitUntil: "networkidle" });
    const tab = page.locator(".task-actionable-tab"), badge = tab.locator("small");
    const refresh = async () => {
      const response = page.waitForResponse(value => new URL(value.url()).pathname === "/api/v1/management/board");
      await page.locator("#refresh").click(); await response;
      await page.waitForFunction(() => document.querySelector("#refresh")?.getAttribute("aria-busy") !== "true");
    };
    const geometry = () => page.locator(".task-catalog-views button, .task-catalog-filters, .task-layout-switch").evaluateAll(elements => elements.map(element => {
      const { x, y, width, height } = element.getBoundingClientRect(); return { x, y, width, height };
    }));
    assert.equal(await tab.getAttribute("data-attention"), "idle");
    const original = await geometry();
    const pending = { ...template, id: "pending-0", title: "需要分配", sortOrder: 100_000, assignees: { ownerId: "", supportIds: [], relatedIds: [] }, owner: "" };
    await f.repository.saveCandidate(pending); await refresh();
    assert.equal(await tab.getAttribute("data-attention"), "pending"); assert.equal(await badge.innerText(), "1");
    assert.deepEqual(await geometry(), original, "a reminder does not move tabs or filters");
    assert.equal(await page.locator(".task-actionable-pulse").count(), 0, "reduced motion suppresses animation");
    await f.repository.saveCandidate({ ...pending, priority: "P0" }); await refresh();
    assert.equal(await tab.getAttribute("data-attention"), "urgent");
    assert.equal(await tab.getAttribute("title"), "待我处理：共 1 项，其中 P0 1 项");
    assert.deepEqual(await geometry(), original, "P0 emphasis has no geometry cost");
    await tab.click();
    await page.waitForFunction(() => document.querySelector(".task-result-count")?.textContent === "1 项任务");
    assert.equal(await tab.getAttribute("data-attention"), "urgent"); assert.equal(await badge.innerText(), "1");
    await page.locator(".task-catalog-views").getByRole("button", { name: "当前任务" }).click();
    await page.waitForFunction(() => document.querySelector(".task-result-count")?.textContent === "101 项任务");
    for (let index = 1; index < 100; index++) await f.repository.saveCandidate({ ...pending, id: `pending-${index}`, sortOrder: pending.sortOrder + index });
    await refresh();
    assert.equal(await badge.innerText(), "99+");
    assert.equal(await tab.getAttribute("aria-label"), "待我处理：共 100 项，其中 P0 1 项");
    assert.deepEqual(await geometry(), original, "99+ does not shift adjacent tabs");
    await page.getByRole("searchbox", { name: "搜索任务" }).fill(template.id);
    await page.getByRole("button", { name: "搜索任务", exact: true }).click();
    await page.waitForFunction(() => document.querySelector(".task-actionable-tab")?.getAttribute("data-attention") === "idle");
    assert.equal(await badge.innerText(), "0");
    await page.getByRole("button", { name: "清除筛选", exact: true }).click();
    await page.waitForFunction(() => document.querySelector(".task-actionable-tab small")?.textContent === "99+");
    await mkdir(".artifacts/task-actionable", { recursive: true });
    for (const theme of ["白昼蓝图", "深海微光"]) {
      await page.locator(".platform-theme > button").click();
      await page.locator("#platform-themes").getByRole("button", { name: theme, exact: true }).click();
      for (const width of [1440, 390, 320]) {
        await page.setViewportSize({ width, height: 1000 });
        await page.locator(".task-catalog-controls").screenshot({ path: `.artifacts/task-actionable/${theme}-${width}.png` });
        assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `no overflow: ${theme} ${width}`);
        assert(await tab.evaluate(element => {
          const content = element.querySelector(".task-actionable-content")!.getBoundingClientRect();
          const row = element.closest(".task-catalog-view-row")!.getBoundingClientRect();
          const switcher = element.closest(".task-catalog-view-row")!.querySelector(".task-layout-switch")!.getBoundingClientRect();
          return content.left >= row.left - 7 && content.right < switcher.left;
        }), `reminder and display buttons do not overlap: ${theme} ${width}`);
      }
      await page.setViewportSize({ width: 1440, height: 1000 });
    }
    for (let index = 0; index < 100; index++) await f.repository.deleteCandidate(`pending-${index}`);
    await refresh();
    assert.equal(await tab.getAttribute("data-attention"), "idle"); assert.equal(await badge.innerText(), "0");
    assert.deepEqual(errors, []);
  } finally { await browser.close(); await f.close(); }
});

it("briefly emphasizes a count increase but not initial loads, repeated refreshes or filter changes", { skip: !executablePath, timeout: 30_000 }, async () => {
  const f = await releaseFlowHttp(), browser = await chromium.launch({ executablePath, headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, reducedMotion: "no-preference" });
  page.setDefaultTimeout(6000);
  try {
    const template = await f.create([], "提醒行为验证");
    await page.route("**/*", async route => {
      if (new URL(route.request().url()).pathname === "/api/v1/auth/me") { const user = flowActor(); return route.fulfill({ json: { user, permissions: user.permissions, groups: [] } }); }
      if (!await fulfillFrontend(route)) await route.continue();
    });
    await page.goto(`${f.base}/management#tasks`, { waitUntil: "networkidle" });
    const pulses: string[] = [];
    await page.exposeFunction("recordTaskPulse", (name: string) => { pulses.push(name); });
    await page.evaluate(() => document.addEventListener("animationstart", event => {
      if (event.animationName === "task-actionable-arrival") void (window as unknown as { recordTaskPulse: (name: string) => Promise<void> }).recordTaskPulse(event.animationName);
    }));
    assert.equal(await page.locator(".task-actionable-pulse").count(), 0);
    await f.repository.saveCandidate({ ...template, id: "new-pending", owner: "", assignees: { ownerId: "", supportIds: [], relatedIds: [] } });
    const response = page.waitForResponse(value => new URL(value.url()).pathname === "/api/v1/management/board");
    await page.evaluate(() => window.dispatchEvent(new Event("focus"))); await response;
    await page.locator(".task-actionable-pulse").waitFor();
    await page.locator(".task-actionable-pulse").waitFor({ state: "detached" });
    assert.equal(pulses.length, 1, "background synchronization attracts attention once");
    await page.locator("#refresh").click();
    await page.waitForFunction(() => document.querySelector("#refresh")?.getAttribute("aria-busy") !== "true");
    await page.getByRole("searchbox", { name: "搜索任务" }).fill(template.id);
    await page.getByRole("button", { name: "搜索任务", exact: true }).click();
    await page.waitForFunction(() => document.querySelector(".task-actionable-tab small")?.textContent === "0");
    await page.getByRole("button", { name: "清除筛选", exact: true }).click();
    await page.waitForFunction(() => document.querySelector(".task-actionable-tab small")?.textContent === "1");
    await page.locator(".task-actionable-tab").click();
    await page.waitForFunction(() => document.querySelector(".task-result-count")?.textContent === "1 项任务");
    assert.equal(await page.locator(".task-actionable-pulse").count(), 0);
    assert.equal(pulses.length, 1, "viewing and changing filters do not retrigger the reminder");
    await page.reload({ waitUntil: "networkidle" });
    assert.equal(await page.locator(".task-actionable-tab").getAttribute("data-attention"), "pending");
    assert.equal(await page.locator(".task-actionable-pulse").count(), 0, "reload preserves emphasis without replaying motion");
  } finally { await browser.close(); await f.close(); }
});
