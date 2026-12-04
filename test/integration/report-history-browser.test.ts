import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import test from "node:test";
import { chromium } from "playwright-core";
import { renderEmptyReportWorkspace } from "../../src/test-reports/page.js";
import type { ReportTaskWorkspace, ReportVersionEntry } from "../../src/test-reports/types.js";
import { fulfillFrontend } from "../helpers/frontend-route.js";

const executablePath = [chromium.executablePath(), "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "/usr/bin/chromium"].find(existsSync);

test("one history entry loads on demand, retries without shifting and discards late results after closing", { skip: !executablePath }, async () => {
  const workspace: ReportTaskWorkspace = { candidateId: "history-task", title: "多平台报告记录", projectName: "Neewer Home", canGenerate: false, targets: [], reports: [] };
  let entries: ReportVersionEntry[] = [], reads = 0, fail = true, hold = false, release: (() => void) | undefined;
  const browser = await chromium.launch({ executablePath, headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.route("**/*", async route => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/workspace") return route.fulfill({ contentType: "text/html", body: renderEmptyReportWorkspace(workspace, false) });
    if (path === "/api/v1/test-reports/workspace/data") return route.fulfill({ json: workspace });
    if (path === "/api/v1/test-reports/workspace/history") {
      reads++;
      if (hold) await new Promise<void>(resolve => { release = resolve; });
      return route.fulfill({ status: fail ? 503 : 200, json: fail ? { error: "暂不可用" } : entries }).catch(() => undefined);
    }
    if (!await fulfillFrontend(route)) await route.abort();
  });
  try {
    await page.goto("http://report-history.test/workspace", { waitUntil: "networkidle" });
    const trigger = page.getByRole("button", { name: "报告记录", exact: true });
    const dialog = page.locator(".rd-history-dialog"), records = page.locator("[data-report-history-records]");
    assert.equal(await trigger.count(), 1);
    assert.equal(reads, 0, "history is fetched only on demand");
    const before = await page.locator("main").boundingBox();
    await trigger.click();
    await page.getByRole("button", { name: "重新读取", exact: true }).waitFor();
    const bounds = await dialog.boundingBox();
    assert.deepEqual(await page.locator("main").boundingBox(), before);
    fail = false;
    await page.getByRole("button", { name: "重新读取", exact: true }).click();
    await dialog.getByText("还没有已签发报告", { exact: true }).waitFor();
    assert.deepEqual(await dialog.boundingBox(), bounds);
    await page.keyboard.press("Escape");
    assert.equal(await trigger.evaluate(el => el === document.activeElement), true);
    hold = true;
    await trigger.click();
    await page.waitForFunction(() => document.querySelector("[data-report-history-records]")?.getAttribute("aria-busy") === "true");
    await page.getByRole("button", { name: "关闭报告记录", exact: true }).click();
    entries = [{ id: "deleted-report", version: 1, generatedAt: "2026-11-28T05:00:00Z", deletedAt: "2026-11-28T06:00:00Z", platforms: [], signers: [], isCurrent: false }];
    release?.(); hold = false;
    await page.waitForLoadState("networkidle");
    assert.equal(await records.locator(".rd-version-record").count(), 0, "a closed request cannot populate the next opening");
    await trigger.click();
    await dialog.getByText("删除第 1 版报告", { exact: true }).waitFor();
    assert.equal(await dialog.locator(".rd-version-record a").count(), 0);
    assert.equal(await dialog.locator("[data-report-state]").count(), 0, "deleted reports only appear as operations, never as report states");
    assert.equal(await dialog.getByRole("region", { name: "操作记录" }).count(), 1);
    assert.deepEqual(await dialog.boundingBox(), bounds);
    await page.mouse.click(2, 2);
    assert.equal(await dialog.isVisible(), false);
    assert.equal(await trigger.evaluate(el => el === document.activeElement), true);
    assert.deepEqual(errors, []);
  } finally { release?.(); await browser.close(); }
});
