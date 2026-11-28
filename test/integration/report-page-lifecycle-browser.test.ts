import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import test from "node:test";
import { chromium } from "playwright-core";
import { renderTestReportPage } from "../../src/test-reports/page.js";
import type { ReportTaskWorkspace } from "../../src/test-reports/types.js";
import { fulfillFrontend } from "../helpers/frontend-route.js";
import { releaseReport } from "../helpers/report-ui-fixture.js";

const executablePath = [chromium.executablePath(), "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "C:/Program Files/Google/Chrome/Application/chrome.exe", "/usr/bin/chromium"].find(existsSync);

test("report body refresh preserves toolbar state and page disposal stops polling and late updates", { skip: !executablePath }, async () => {
  const report = structuredClone(releaseReport);
  report.approvalState = "draft";
  report.actions = { edit: true, submit: true, withdraw: false, revise: false, sign: false, return: false };
  const workspace: ReportTaskWorkspace = { candidateId: report.candidateId, projectName: report.projectName,
    title: report.model.document.taskTitle, canGenerate: true,
    targets: report.model.platformResults.map(target => ({ id: target.targetId, platform: target.platform, ready: true })), reports: [] };
  const browser = await chromium.launch({ executablePath, headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, reducedMotion: "reduce" });
  const errors: string[] = [], reads = { report: 0, workspace: 0 };
  let releaseRead: (() => void) | undefined, holdRead = false;
  page.on("pageerror", error => errors.push(error.message));
  await page.clock.install({ time: new Date("2026-01-01T00:00:00Z") });
  await page.clock.pauseAt(new Date("2026-01-01T00:01:00Z"));
  await page.route("**/*", async route => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/report") return route.fulfill({ contentType: "text/html", body: renderTestReportPage(report, { workspace, canGenerate: true, canSign: true }) });
    if (path === `/api/v1/test-reports/${report.id}`) {
      reads.report++;
      if (holdRead) await new Promise<void>(resolve => { releaseRead = resolve; });
      return route.fulfill({ json: report }).catch(() => undefined);
    }
    if (path === "/api/v1/test-reports/workspace/data") { reads.workspace++; return route.fulfill({ json: workspace }); }
    if (!await fulfillFrontend(route)) await route.abort();
  });
  const refreshTick = async () => {
    const responses = Promise.all([
      page.waitForResponse(response => response.url().endsWith(`/api/v1/test-reports/${report.id}`)),
      page.waitForResponse(response => response.url().includes("/api/v1/test-reports/workspace/data")),
    ]);
    await page.clock.runFor(15000);
    await responses;
    await page.waitForLoadState("networkidle");
  };
  try {
    await page.goto("http://report-lifecycle.test/report", { waitUntil: "networkidle" });
    assert.deepEqual(reads, { report: 1, workspace: 1 });
    await page.getByRole("button", { name: "下载报告", exact: true }).click();
    await page.evaluate(() => { document.querySelector<HTMLElement>(".rd-toolbar")!.dataset.retained = "true"; });
    for (const revision of [1, 2, 3]) {
      report.fingerprint = String(revision).repeat(64);
      report.model.document.reportTitle = `修正后的报告 ${revision}`;
      report.model.regressionScopeText = revision === 2 ? "" : "登录与设备连接";
      await refreshTick();
      await page.waitForFunction(title => document.querySelector(".rd-cover-subtitle")?.textContent === title, report.model.document.reportTitle);
      await page.waitForLoadState("networkidle");
      assert.deepEqual(reads, { report: revision + 1, workspace: revision + 1 });
      assert.equal(await page.locator(".rd-toolbar").getAttribute("data-retained"), "true");
      assert.equal(await page.locator("[data-report-download-toggle]").getAttribute("aria-expanded"), "true");
      assert.equal(await page.locator('.rd-toc [data-report-nav="scope"]').count(), revision === 2 ? 0 : 1);
    }
    // A bfcache transition keeps this same live page usable when it resumes.
    await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true })));
    await refreshTick();
    assert.deepEqual(reads, { report: 5, workspace: 5 });
    // A real departure cancels in-flight work and removes all refresh sources.
    holdRead = true;
    const pendingRead = page.waitForRequest(request => request.url().endsWith(`/api/v1/test-reports/${report.id}`));
    await page.evaluate(() => document.body.dispatchEvent(new Event("report-refresh")));
    await pendingRead;
    await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: false })));
    report.fingerprint = "f".repeat(64);
    report.model.document.reportTitle = "迟到的响应";
    releaseRead?.();
    const stopped = { ...reads };
    await page.evaluate(() => { window.dispatchEvent(new Event("focus")); document.body.dispatchEvent(new Event("report-refresh")); });
    await page.clock.runFor(45000);
    await page.waitForLoadState("networkidle");
    assert.deepEqual(reads, stopped);
    assert.equal(await page.locator(".rd-cover-subtitle").textContent(), "修正后的报告 3");
    assert.equal(await page.locator("body").getAttribute("data-enhanced"), null);
    assert.deepEqual(errors, []);
  } finally { releaseRead?.(); await browser.close(); }
});
