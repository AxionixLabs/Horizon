import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { it } from "node:test";
import { chromium } from "playwright-core";
import { catalogFixture } from "../helpers/task-catalog-fixture.js";
import { flowActor } from "../helpers/release-flow-http.js";
import { fulfillFrontend } from "../helpers/frontend-route.js";

const executablePath = [chromium.executablePath(), "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "/usr/bin/chromium"].find(existsSync);

it("keeps a thousand-task workspace bounded, searchable and stable across pagination, views and detail reads", { skip: !executablePath, timeout: 60_000 }, async () => {
  const f = await catalogFixture(), browser = await chromium.launch({ executablePath, headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, reducedMotion: "reduce" }); page.setDefaultTimeout(8000);
  const errors: string[] = []; page.on("pageerror", error => errors.push(error.message));
  const detailReads: string[] = [];
  page.on("request", request => { if (/\/management\/tasks\/task-\d+$/.test(new URL(request.url()).pathname) && request.method() === "GET") detailReads.push(request.url()); });
  try {
    await page.route("**/*", async route => {
      if (new URL(route.request().url()).pathname === "/api/v1/auth/me") { const user = flowActor(); return route.fulfill({ json: { user, permissions: user.permissions, groups: [] } }); }
      if (!await fulfillFrontend(route)) await route.continue();
    });
    await page.goto(`${f.base}/management#tasks`, { waitUntil: "networkidle" });
    await page.waitForFunction(() => document.querySelectorAll(".task-card").length === 24);
    assert.equal(detailReads.length, 0);
    assert.match(await page.locator(".task-result-count").innerText(), /900/);
    await mkdir(".artifacts/task-catalog", { recursive: true });
    await page.screenshot({ path: ".artifacts/task-catalog/cards-light.png" });
    await page.getByRole("button", { name: "下一页任务" }).click();
    await page.waitForFunction(() => (document.querySelector('[aria-label="任务页码"]') as HTMLInputElement)?.value === "2");
    const firstOnPage = await page.locator(".task-card").first().getAttribute("data-task-id");
    await page.locator("[data-task-open]").first().click();
    await page.locator("#evidence-modal .detail-header").waitFor();
    assert.equal(detailReads.length, 1);
    await page.getByRole("tab", { name: /需求内容/ }).click();
    assert.match(await page.locator("#requirement-summary").inputValue(), /完整需求正文/);
    await page.locator("#close-evidence").click();
    assert.equal(await page.locator(".task-card").first().getAttribute("data-task-id"), firstOnPage);
    await page.reload({ waitUntil: "networkidle" });
    assert.equal(await page.getByLabel("任务页码").inputValue(), "2");
    await page.locator('input[aria-label="搜索任务"]').fill("task-0999");
    await page.getByRole("button", { name: "搜索任务", exact: true }).click();
    await page.waitForFunction(() => document.querySelectorAll(".task-card").length === 1);
    assert.equal(await page.locator(".task-card").getAttribute("data-task-id"), "task-0999");
    await page.getByRole("button", { name: "保存筛选", exact: true }).click();
    await page.getByLabel("视图名称").fill("精确任务"); await page.locator("#task-save-view").getByRole("button", { name: "保存", exact: true }).click();
    await page.getByRole("button", { name: "清除筛选", exact: true }).click();
    await page.waitForFunction(() => document.querySelectorAll(".task-card").length === 24);
    await page.getByRole("button", { name: "历史任务" }).click();
    await page.waitForFunction(() => document.querySelectorAll(".task-list-row").length === 50);
    assert.equal(await page.locator('.task-list [draggable="true"]').count(), 0);
    await page.screenshot({ path: ".artifacts/task-catalog/history-light.png" });
    await page.getByRole("button", { name: "归档", exact: true }).first().click();
    await page.getByRole("dialog", { name: "归档任务", exact: true }).getByRole("button", { name: "归档", exact: true }).click();
    await page.waitForFunction(() => document.querySelectorAll(".task-list-row").length === 49);
    await page.getByRole("button", { name: "已归档" }).click();
    await page.waitForFunction(() => document.querySelector(".task-result-count")?.textContent === "51 项任务");
    await page.getByRole("button", { name: "恢复", exact: true }).first().click();
    await page.waitForFunction(() => document.querySelector(".task-result-count")?.textContent === "50 项任务");
    await page.getByRole("button", { name: "当前任务" }).click();
    await page.waitForFunction(() => document.querySelectorAll(".task-card").length === 24);
    await page.getByRole("button", { name: "注意队列" }).click();
    await page.waitForFunction(() => document.querySelectorAll(".attention-task").length === 6);
    await page.getByRole("button", { name: "下一页事项" }).click();
    await page.locator('.attention-list[aria-busy="false"]').waitFor();
    await page.locator(".attention-platform").last().click();
    await page.locator("#close-evidence").waitFor(); await page.locator("#close-evidence").click();
    if (await page.locator("#notice button").isVisible()) await page.locator("#notice button").click();
    await page.locator(".platform-theme > button").click();
    await page.getByRole("button", { name: "深海微光", exact: true }).click();
    await page.screenshot({ path: ".artifacts/task-catalog/cards-dark.png" });
    await page.locator(".platform-theme > button").click();
    await page.getByRole("button", { name: "白昼蓝图", exact: true }).click();
    for (const width of [1440, 768, 390]) {
      await page.setViewportSize({ width, height: 1000 });
      await page.screenshot({ path: `.artifacts/task-catalog/cards-${width}.png` });
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `overflow at ${width}`);
    }
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.getByRole("button", { name: "列表视图", exact: true }).click();
    await page.waitForFunction(() => document.querySelectorAll(".task-list-row").length === 50);
    await page.screenshot({ path: ".artifacts/task-catalog/list.png" });
    await page.goto(`${f.base}/management?task=task-0999#tasks`, { waitUntil: "networkidle" });
    await page.locator("#close-evidence").waitFor(); assert.match(await page.locator("#evidence-title").innerText(), /999/);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); await f.close(); }
});
