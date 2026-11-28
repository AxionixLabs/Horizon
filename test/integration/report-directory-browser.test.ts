import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import test from "node:test";
import { chromium } from "playwright-core";
import { flowActor, releaseFlowHttp } from "../helpers/release-flow-http.js";
import { seedReportDirectory } from "../helpers/report-directory-fixture.js";
import { fulfillFrontend } from "../helpers/frontend-route.js";

const executablePath = [chromium.executablePath(), "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "C:/Program Files/Google/Chrome/Application/chrome.exe", "/usr/bin/chromium"].find(existsSync);
test("report directory finds history, preserves filters, refreshes signatures and keeps pagination stable", { skip: !executablePath }, async () => {
  const f = await releaseFlowHttp();
  const reports = await seedReportDirectory(f.reports);
  const browser = await chromium.launch({ executablePath, headless: true });
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, reducedMotion: "reduce" });
    const page = await context.newPage(); page.setDefaultTimeout(10000);
    const errors: string[] = []; page.on("pageerror", error => errors.push(error.message));
    let fail = false, gate: Promise<void> | undefined, releaseRead: (() => void) | undefined;
    await context.route("**/*", async route => {
      const path = new URL(route.request().url()).pathname;
      if (path === "/api/v1/auth/me") { const user = flowActor("member"); return route.fulfill({ json: { user, permissions: user.permissions, groups: [] } }); }
      if (path === "/api/v1/test-reports/list") {
        if (gate) await gate;
        if (fail) return route.fulfill({ status: 500, json: { error: "报告列表暂时无法读取，请重试" } });
      }
      if (!await fulfillFrontend(route)) await route.continue();
    });
    await page.goto(`${f.base}/management#reports`, { waitUntil: "networkidle" });
    const rows = page.locator(".report-directory-row"), pager = page.locator(".report-directory-pagination");
    await page.waitForFunction(() => document.querySelectorAll(".report-directory-row").length === 7);
    const firstBottom = (await pager.boundingBox())!.y;
    await mkdir(".artifacts/report-directory", { recursive: true });
    await page.screenshot({ path: ".artifacts/report-directory/desktop.png", fullPage: true });
    await page.getByRole("button", { name: "下一页报告", exact: true }).click();
    await page.waitForFunction(() => document.querySelectorAll(".report-directory-row").length === 3);
    assert.ok(Math.abs((await pager.boundingBox())!.y - firstBottom) < 1);
    assert.match(page.url(), /page=2/);
    await page.reload({ waitUntil: "networkidle" }); assert.equal(await rows.count(), 3);
    await page.getByRole("button", { name: "全部版本", exact: true }).click();
    await page.waitForFunction(() => document.querySelector(".report-directory-count")?.textContent === "共 11 份");
    assert.equal(await rows.count(), 7);
    await page.getByRole("button", { name: "下一页报告", exact: true }).click();
    await page.locator('[data-report-id="directory-historical"]').waitFor();
    assert.match(await rows.last().innerText(), /历史版本/);
    const [reportPage] = await Promise.all([context.waitForEvent("page"), rows.last().locator(".report-directory-open").click()]);
    await reportPage.waitForLoadState("networkidle");
    assert.match(reportPage.url(), /directory-historical\/page$/); assert.equal(await reportPage.locator("#app-shell").count(), 0);
    await reportPage.close(); assert.match(page.url(), /page=2/);
    await page.getByRole("searchbox", { name: "搜索报告" }).fill(`${f.base}/api/v1/test-reports/directory-historical/page`);
    await page.getByRole("button", { name: "搜索", exact: true }).click();
    await page.waitForFunction(() => document.querySelectorAll(".report-directory-row").length === 1);
    assert.match(await rows.first().innerText(), /旧版 100%_ 回归 <script>/);
    assert.equal(await rows.locator("script").count(), 0);
    const singleBottom = (await pager.boundingBox())!.y, singleRow = (await rows.first().boundingBox())!;
    assert.ok(singleBottom - singleRow.y - singleRow.height < 2, "one report must not reserve six empty rows");
    await page.screenshot({ path: ".artifacts/report-directory/single-report.png", fullPage: true });
    await page.getByRole("searchbox", { name: "搜索报告" }).fill("不存在的内容");
    await page.getByRole("button", { name: "搜索", exact: true }).click();
    await page.getByText("没有匹配的报告", { exact: true }).waitFor();
    assert.ok((await pager.boundingBox())!.y < firstBottom, "empty state is compact");
    const emptyBottom = (await pager.boundingBox())!.y;
    gate = new Promise<void>(resolve => { releaseRead = resolve; });
    await page.getByRole("button", { name: "刷新列表", exact: true }).click();
    assert.equal((await pager.boundingBox())!.y, emptyBottom, "empty-state refresh must preserve the footer");
    gate = undefined; releaseRead!();
    await page.waitForFunction(() => document.querySelector(".report-directory-body")?.getAttribute("aria-busy") === "false");
    await page.getByRole("button", { name: "清除筛选", exact: true }).click();
    await page.locator("#report-project-select > button").click();
    await page.getByRole("option", { name: "Neewer Home", exact: true }).click();
    await page.waitForFunction(() => document.querySelector(".report-directory-count")?.textContent === "共 5 份");
    await page.locator("#report-approval-select > button").click();
    assert.deepEqual(await page.getByRole("option").allTextContents(), ["全部状态", "草稿", "待签发", "已签发"]);
    await page.getByRole("option", { name: "已签发", exact: true }).click();
    await page.waitForFunction(() => document.querySelectorAll(".report-directory-row").length === 2);
    await page.goBack(); await page.waitForFunction(() => document.querySelectorAll(".report-directory-row").length === 5);
    // Refresh keeps visible rows, and a changed signature comes back from stored data.
    const changed = reports[8]!; changed.approvalState = "signed"; changed.signatures = [{ userId: "admin", displayName: "新签发人", role: "admin", signedAt: changed.generatedAt }];
    await f.reports.saveReport(changed);
    gate = new Promise<void>(resolve => { releaseRead = resolve; });
    const refreshBottom = (await pager.boundingBox())!.y;
    await page.getByRole("button", { name: "刷新列表", exact: true }).click();
    assert.equal(await rows.count(), 5); assert.equal(await page.locator(".report-directory-empty").count(), 0);
    assert.equal((await pager.boundingBox())!.y, refreshBottom);
    gate = undefined; releaseRead!();
    await page.getByText("新签发人", { exact: true }).waitFor();
    fail = true; await page.getByRole("button", { name: "刷新列表", exact: true }).click();
    await page.getByRole("alert").waitFor(); assert.equal(await rows.count(), 5);
    assert.equal((await pager.boundingBox())!.y, refreshBottom, "read errors must not shift the list or footer");
    fail = false; await page.getByRole("button", { name: "重试", exact: true }).click();
    await page.getByRole("alert").waitFor({ state: "hidden" });
    await page.goto(`${f.base}/management#reports`, { waitUntil: "networkidle" });
    for (const theme of ["blueprint", "paper", "ocean", "amber"]) {
      await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme);
      await page.screenshot({ path: `.artifacts/report-directory/${theme}.png`, fullPage: true });
    }
    for (const width of [1024, 768, 390, 320]) {
      await page.setViewportSize({ width, height: 1000 });
      await page.screenshot({ path: `.artifacts/report-directory/width-${width}.png`, fullPage: true });
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `overflow at ${width}`);
      const sizes = await rows.evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect().height));
      assert.ok(sizes.every(size => size === sizes[0]));
      if (width > 720) {
        await page.locator(".platform-sidebar-toggle").click();
        await page.screenshot({ path: `.artifacts/report-directory/expanded-${width}.png`, fullPage: true });
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `expanded sidebar overflow at ${width}`);
        await page.locator(".platform-sidebar-toggle").click();
      }
    }
    assert.deepEqual(errors, []);
  } finally { await browser.close(); await f.close(); }
});
