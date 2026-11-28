import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import test from "node:test";
import { chromium } from "playwright-core";
import { flowActor, releaseFlowHttp } from "../helpers/release-flow-http.js";
import { seedReportDirectory } from "../helpers/report-directory-fixture.js";
import { fulfillFrontend } from "../helpers/frontend-route.js";

const executablePath = [chromium.executablePath(), "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "C:/Program Files/Google/Chrome/Application/chrome.exe", "/usr/bin/chromium"].find(existsSync);
test("only superadmin sees deletion, confirms exact snapshot, preserves layout, and recovers a lost delete response without replay", { skip: !executablePath }, async () => {
  const f = await releaseFlowHttp(); const reports = await seedReportDirectory(f.reports);
  const browser = await chromium.launch({ executablePath, headless: true });
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, reducedMotion: "reduce" });
    const page = await context.newPage(); page.setDefaultTimeout(10000);
    let actor = "root", loseResponse = false, deletes = 0;
    let gate: Promise<void> | undefined, releaseRead: (() => void) | undefined;
    await context.route("**/*", async route => {
      const path = new URL(route.request().url()).pathname;
      if (path === "/api/v1/auth/me") { const user = flowActor(actor); return route.fulfill({ json: { user, permissions: user.permissions, groups: [] } }); }
      if (path === "/api/v1/test-reports/list" && gate) await gate;
      if (route.request().method() === "DELETE") {
        deletes++;
        if (loseResponse) { await route.fetch(); return route.abort("failed"); }
      }
      if (!await fulfillFrontend(route)) await route.continue();
    });
    const rows = page.locator(".report-directory-row"), pager = page.locator(".report-directory-pagination");
    await page.goto(`${f.base}/management#reports`, { waitUntil: "networkidle" });
    assert.equal(await page.locator(".report-directory-delete").count(), 7);
    const footerY = (await pager.boundingBox())!.y;
    await rows.first().getByRole("button", { name: /^删除报告快照/ }).click();
    const dialog = page.getByRole("dialog", { name: "删除报告快照" });
    await dialog.waitFor(); assert.match(await dialog.innerText(), /已上线平台不回退/);
    await mkdir(".artifacts/report-directory", { recursive: true });
    await page.screenshot({ path: ".artifacts/report-directory/delete-confirm.png", fullPage: true });
    await dialog.getByRole("button", { name: "取消", exact: true }).click();
    assert.equal(deletes, 0); assert.equal((await pager.boundingBox())!.y, footerY);
    // A changed review in another tab must be re-confirmed, not silently discarded.
    reports[9]!.reviewRevision = 1; await f.reports.saveReport(reports[9]!);
    await rows.first().getByRole("button", { name: /^删除报告快照/ }).click();
    await dialog.getByRole("button", { name: "删除快照", exact: true }).click();
    await page.getByText("报告内容或状态已变化，请刷新列表后重新确认删除", { exact: true }).waitFor();
    await page.waitForFunction(() => document.querySelector(".report-directory-body")?.getAttribute("aria-busy") === "false");
    assert.equal(await rows.count(), 7); assert.ok(await f.reports.findReport(reports[9]!.id));
    loseResponse = true;
    await rows.first().getByRole("button", { name: /^删除报告快照/ }).click();
    await dialog.getByRole("button", { name: "删除快照", exact: true }).click();
    await page.waitForFunction(() => document.querySelector(".report-directory-count")?.textContent === "共 9 份");
    assert.equal(deletes, 2); assert.equal(await f.reports.findReport(reports[9]!.id), undefined);
    assert.equal((await pager.boundingBox())!.y, footerY);
    // Filtering holds the previous rows and footer until the response arrives.
    gate = new Promise<void>(resolve => { releaseRead = resolve; });
    await page.getByRole("searchbox", { name: "搜索报告" }).fill(reports[8]!.id);
    await page.getByRole("button", { name: "搜索", exact: true }).click();
    assert.equal(await rows.count(), 7); assert.equal((await pager.boundingBox())!.y, footerY);
    gate = undefined; releaseRead!();
    await page.waitForFunction(() => document.querySelectorAll(".report-directory-row").length === 1);
    if (await page.getByRole("button", { name: "关闭提示", exact: true }).isVisible()) await page.getByRole("button", { name: "关闭提示", exact: true }).click();
    for (const width of [1440, 768, 390, 320]) {
      await page.setViewportSize({ width, height: 1000 });
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      const row = (await rows.first().boundingBox())!, footer = (await pager.boundingBox())!;
      assert.ok(footer.y - row.y - row.height < 2);
      await page.screenshot({ path: `.artifacts/report-directory/single-superadmin-${width}.png`, fullPage: true });
    }
    // Deleting the last match shows a real empty state and keeps pagination valid.
    await rows.first().getByRole("button", { name: /^删除报告快照/ }).click();
    await dialog.getByRole("button", { name: "删除快照", exact: true }).click();
    await page.getByText("没有匹配的报告", { exact: true }).waitFor();
    assert.equal(deletes, 3); assert.match(await pager.innerText(), /1 \/ 1/);
    for (actor of ["admin", "member"]) {
      await page.goto(`${f.base}/management#reports`, { waitUntil: "networkidle" });
      await page.reload({ waitUntil: "networkidle" });
      assert.equal(await page.locator(".report-directory-delete").count(), 0);
      assert.equal(await rows.count(), 7);
    }
  } finally { await browser.close(); await f.close(); }
});
