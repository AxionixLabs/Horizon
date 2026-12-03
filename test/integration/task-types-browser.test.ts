import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { it } from "node:test";
import { chromium, type Page } from "playwright-core";
import { catalogFixture } from "../helpers/task-catalog-fixture.js";
import { flowActor, releaseFlowHttp } from "../helpers/release-flow-http.js";
import { fulfillFrontend } from "../helpers/frontend-route.js";
import type { DeliveryProject } from "../../src/release-testing/types.js";
import { ReleaseTestingService } from "../../src/release-testing/service.js";
import { prepareTaskStage } from "../helpers/release-testing-fixture.js";
import type { TestReport } from "../../src/test-reports/types.js";

const executablePath = [chromium.executablePath(), "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "/usr/bin/chromium"].find(existsSync);
async function routePage(page: Page) {
  page.setDefaultTimeout(7000);
  await page.route("**/*", async route => {
    if (new URL(route.request().url()).pathname === "/api/v1/auth/me") {
      const user = flowActor(); return route.fulfill({ json: { user, permissions: user.permissions, groups: [] } });
    }
    if (!await fulfillFrontend(route)) await route.continue();
  });
}

it("groups new-task choices once, supports keyboard selection and retains manual choices across businesses", { skip: !executablePath }, async () => {
  const f = await releaseFlowHttp(), browser = await chromium.launch({ executablePath, headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, reducedMotion: "reduce" });
  const errors: string[] = []; page.on("pageerror", error => errors.push(error.message));
  try {
    const tools = await f.json<DeliveryProject>("/api/v1/management/projects", "POST", { name: "效能分类", owner: "负责人", business: "productivity" }, "root", 201);
    await routePage(page);
    await page.goto(`${f.base}/management#tasks`, { waitUntil: "networkidle" });
    const project = async (id: string) => {
      await page.locator("#project-id-select .custom-select-trigger").click();
      await page.locator(`#project-id-options [data-value="${id}"]`).click();
    };
    await page.locator("#new-candidate").click();
    await project(tools.id);
    assert.equal(await page.locator("#candidate-task-type").inputValue(), "测试工具建设");
    await project(f.project.id);
    assert.equal(await page.locator("#candidate-task-type").inputValue(), "需求测试");
    await page.locator("#candidate-task-type-select .custom-select-trigger").click();
    assert.deepEqual(await page.locator("#candidate-task-type-options .select-group-label").allTextContents(), ["交付验证", "问题验证", "测试工程", "其他"]);
    const values = await page.locator("#candidate-task-type-options [role=option]").evaluateAll(nodes => nodes.map(node => node.getAttribute("data-value")));
    assert.equal(values.length, 15); assert.equal(new Set(values).size, 15);
    await page.locator('#candidate-task-type-options [data-value="需求测试"]').click();
    await project(tools.id);
    assert.equal(await page.locator("#candidate-task-type").inputValue(), "需求测试");
    await page.locator("#candidate-task-type-select .custom-select-trigger").click();
    await page.keyboard.press("End");
    assert.equal(await page.evaluate(() => document.activeElement?.getAttribute("data-value")), "其他");
    await page.keyboard.press("ArrowUp"); await page.keyboard.press("Enter");
    assert.equal(await page.locator("#candidate-task-type").inputValue(), "技术预研");
    await page.locator("#candidate-title").fill("保留人工分类");
    await page.locator('#candidate-form button[type="submit"]').click();
    await page.locator("#modal").waitFor({ state: "hidden" });
    assert.equal((await f.repository.listCandidates()).find(task => task.title === "保留人工分类")?.taskType, "技术预研");
    await page.getByRole("button", { name: "关闭提示", exact: true }).click();

    await page.locator("#new-candidate").click(); await project(tools.id);
    assert.equal(await page.locator("#candidate-task-type").inputValue(), "测试工具建设", "new tasks have independent choice state");
    await mkdir(".artifacts/task-types", { recursive: true });
    for (const width of [1440, 390, 320]) {
      await page.setViewportSize({ width, height: 1000 });
      await page.locator("#candidate-task-type-select .custom-select-trigger").click();
      const popup = page.locator("#candidate-task-type-select .select-popover");
      const bounds = (await popup.boundingBox())!;
      assert(bounds.x >= 0 && bounds.x + bounds.width <= width + 1);
      assert(bounds.y >= 0 && bounds.y + bounds.height <= 1001);
      assert(await popup.evaluate(node => node.scrollWidth <= node.clientWidth + 1));
      assert(await popup.evaluate(node => {
        const item = node.querySelector('[role=option][aria-selected="true"]')!.getBoundingClientRect();
        const list = node.querySelector('[role=listbox]')!.getBoundingClientRect();
        return item.top >= list.top - 1 && item.bottom <= list.bottom + 1;
      }), "the selected type remains visible when reopening a long grouped menu");
      assert(await popup.locator(".select-option-copy small").evaluateAll(nodes => nodes.every(node => node.scrollWidth <= node.clientWidth + 1)), "classification descriptions fit the menu");
      await page.screenshot({ path: `.artifacts/task-types/create-${width}.png` });
      await page.keyboard.press("Escape");
      assert(await page.locator("#modal").isVisible(), "Escape closes only the select menu");
    }
    await page.locator("#candidate-title").fill("默认效能分类");
    await page.locator('#candidate-form button[type="submit"]').click();
    await page.locator("#modal").waitFor({ state: "hidden" });
    assert.equal((await f.repository.listCandidates()).find(task => task.title === "默认效能分类")?.taskType, "测试工具建设");
    assert.deepEqual(errors, []);
  } finally { await browser.close(); await f.close(); }
});

it("persists type filters in saved views and refreshes, clears them and keeps controls aligned at narrow widths", { skip: !executablePath }, async () => {
  const f = await catalogFixture(60), browser = await chromium.launch({ executablePath, headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, reducedMotion: "reduce" });
  const errors: string[] = []; page.on("pageerror", error => errors.push(error.message));
  try {
    for (const id of ["task-0001", "task-0031"]) {
      const task = await f.read(id); task.taskType = "线上问题"; await f.repository.saveCandidate(task);
    }
    await routePage(page);
    await page.goto(`${f.base}/management#tasks`, { waitUntil: "networkidle" });
    await page.locator("#task-filter-type-select .custom-select-trigger").click();
    const typeOptions = page.locator("#task-filter-type-options");
    assert.deepEqual(await typeOptions.locator(".select-group-count").allTextContents(), ["52", "2", "0", "0"]);
    assert.equal(await typeOptions.getByRole("option", { name: "全部类型", exact: true }).getAttribute("aria-description"), "54 项");
    assert.equal(await typeOptions.getByRole("option", { name: "线上问题", exact: true }).getAttribute("aria-description"), "2 项");
    assert.equal(await typeOptions.getByRole("option").count(), 16);
    await page.locator('#task-filter-type-options [data-value="线上问题"]').click();
    const expectCount = (count: number) => page.waitForFunction(value => document.querySelector(".task-result-count")?.textContent === `${value} 项任务`, count);
    await expectCount(2);
    assert.deepEqual(await page.locator(".thread-kind").allTextContents(), ["线上问题", "线上问题"]);
    await page.getByRole("button", { name: "保存筛选", exact: true }).click();
    await page.getByLabel("视图名称").fill("线上跟进");
    await page.locator("#task-save-view").getByRole("button", { name: "保存", exact: true }).click();
    await page.getByRole("button", { name: "清除筛选", exact: true }).click(); await expectCount(54);
    assert.equal(await page.locator("#task-filter-type").inputValue(), "");
    await page.getByRole("button", { name: "线上跟进", exact: true }).click(); await expectCount(2);
    await page.reload({ waitUntil: "networkidle" }); await expectCount(2);
    assert.equal(await page.locator("#task-filter-type").inputValue(), "线上问题");
    await page.getByRole("button", { name: "历史任务" }).click(); await expectCount(0);
    await page.locator("#task-filter-type-select .custom-select-trigger").click();
    assert.deepEqual(await typeOptions.locator(".select-group-count").allTextContents(), ["3", "0", "0", "0"]);
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "当前任务" }).click(); await expectCount(2);
    await page.locator("#task-filter-priority-select .custom-select-trigger").click();
    await page.locator('#task-filter-priority-options [data-value="P0"]').click(); await expectCount(0);
    await page.locator("#task-filter-type-select .custom-select-trigger").click();
    assert.deepEqual(await typeOptions.locator(".select-group-count").allTextContents(), ["24", "0", "0", "0"]);
    await typeOptions.getByRole("option", { name: "全部类型", exact: true }).click(); await expectCount(24);
    await page.getByRole("button", { name: "线上跟进", exact: true }).click(); await expectCount(2);
    await mkdir(".artifacts/task-types", { recursive: true });
    for (const width of [1440, 1024, 768, 390, 320]) {
      await page.setViewportSize({ width, height: 1000 });
      const controls = page.locator(".task-catalog-controls");
      await controls.scrollIntoViewIfNeeded();
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
      assert(await controls.evaluate(node => node.scrollWidth <= node.clientWidth + 1));
      const boxes = await page.locator(".task-catalog-filters > *").evaluateAll(nodes => nodes.map(node => {
        const box = node.getBoundingClientRect(); return { x: box.x, y: box.y, width: box.width, height: box.height };
      }));
      assert(boxes.every(box => box.height === 36 && box.width >= 100), `${width}: filter controls have consistent height and usable width`);
      if (width === 1440) assert.equal(new Set(boxes.map(box => box.y)).size, 1, "all filters share one desktop row");
      await controls.screenshot({ path: `.artifacts/task-types/filters-${width}.png` });
      await page.locator("#task-filter-type-select .custom-select-trigger").click();
      const popup = page.locator("#task-filter-type-select .select-popover");
      const bounds = (await popup.boundingBox())!;
      assert(bounds.x >= 0 && bounds.x + bounds.width <= width + 1);
      assert(await popup.locator(".select-option-copy > span").evaluateAll(nodes => nodes.every(node => node.scrollWidth <= node.clientWidth + 1)), "counts do not truncate type labels");
      assert.deepEqual(await typeOptions.locator(".select-group-count").allTextContents(), ["52", "2", "0", "0"], "type selection and saved views preserve the comparison scope");
      await page.screenshot({ path: `.artifacts/task-types/counts-${width}.png` });
      await page.keyboard.press("Escape");
    }
    assert.deepEqual(errors, []);
  } finally { await browser.close(); await f.close(); }
});

it("shows one type and owner per requirement across platforms in compact, responsive report tables", { skip: !executablePath }, async () => {
  const f = await releaseFlowHttp(), browser = await chromium.launch({ executablePath, headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, reducedMotion: "reduce" });
  const errors: string[] = []; page.on("pageerror", error => errors.push(error.message));
  try {
    const service = new ReleaseTestingService(f.repository), targets = ["home-android", "home-ios"];
    const a = await f.create(targets, "设备连接与版本适配验证"), b = await f.create(targets, "测试设备资源与账号管理完善");
    await f.update(a.id, { taskType: "系统兼容" }); await f.update(b.id, { taskType: "测试资源管理" });
    for (const task of [a, b]) await prepareTaskStage(service, task.id, { progress: "release-flow" });
    const report = await f.json<TestReport>("/api/v1/test-reports", "POST", {
      candidateId: a.id, targetIds: targets, scopes: [a, b].map(task => ({ candidateId: task.id, targetIds: targets })),
    }, "root", 201);
    await routePage(page);
    await page.goto(`${f.base}/api/v1/test-reports/workspace?candidateId=${a.id}&report=${report.id}`, { waitUntil: "networkidle" });
    const scope = page.getByRole("region", { name: "关联需求与测试范围", exact: true });
    assert.deepEqual(await scope.locator(".rd-requirement-type").allTextContents(), ["系统兼容", "测试资源管理"]);
    assert.equal(await scope.getByRole("link", { name: a.title, exact: true }).count(), 1);
    assert.equal(await scope.locator("tbody tr").count(), 4);
    assert.equal(await scope.locator('td[rowspan="2"]').count(), 4);
    assert.equal(await page.locator(".rd-eyebrow").innerText(), "2 类任务");
    await mkdir(".artifacts/task-types", { recursive: true });
    for (const width of [1440, 768, 390, 320]) {
      await page.setViewportSize({ width, height: 1000 });
      await scope.scrollIntoViewIfNeeded();
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
      assert(await scope.evaluate(node => node.scrollWidth <= node.clientWidth + 1), "the four-column table fits without horizontal scrolling");
      assert(await scope.locator(".rd-requirement-type").evaluateAll(nodes => nodes.every(node => node.scrollWidth <= node.clientWidth + 1)));
      assert(await scope.locator("td").evaluateAll(nodes => nodes.every(node => getComputedStyle(node).verticalAlign === "middle")));
      assert(await scope.locator("tr > td[rowspan]:nth-child(2)").evaluateAll(nodes => nodes.every(node => {
        const range = document.createRange(); range.selectNodeContents(node);
        return range.getBoundingClientRect().height <= parseFloat(getComputedStyle(node).lineHeight) + 1;
      })), "short owner names remain on one line at narrow widths");
      await scope.screenshot({ path: `.artifacts/task-types/report-${width}.png` });
    }
    await page.emulateMedia({ media: "print" });
    assert(await scope.isVisible());
    assert.equal(await scope.locator(".rd-requirement-type").count(), 2);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); await f.close(); }
});
