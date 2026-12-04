import assert from "node:assert/strict";
import test from "node:test";
import { holdReportSignature } from "../helpers/report-signing-browser.js";
import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { chromium } from "playwright-core";
import { flowActor, releaseFlowHttp } from "../helpers/release-flow-http.js";
import { fulfillFrontend } from "../helpers/frontend-route.js";

const executablePath = [chromium.executablePath(), "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "C:/Program Files/Google/Chrome/Application/chrome.exe", "/usr/bin/chromium"].find(existsSync);

test("browser switches platforms in place from the first platform, generates one two-platform report and launches each independently", { skip: !executablePath }, async () => {
  const f = await releaseFlowHttp();
  const task = await f.create();
  const browser = await chromium.launch({ executablePath, headless: true });
  try {
    const context = await browser.newContext({ viewport: { width: 1366, height: 900 }, reducedMotion: "reduce" });
    const page = await context.newPage(); page.setDefaultTimeout(12000);
    const errors: string[] = []; let generates = 0;
    page.on("pageerror", error => errors.push(error.message));
    await context.setExtraHTTPHeaders({ "x-test-actor": "root" });
    await context.route("**/*", async route => {
      const path = new URL(route.request().url()).pathname;
      if (path === "/api/v1/auth/me") { const user = flowActor(); return route.fulfill({ json: { user, permissions: user.permissions, groups: [] } }); }
      if (path === "/api/v1/test-reports" && route.request().method() === "POST") generates++;
      if (!await fulfillFrontend(route)) await route.continue();
    });
    await page.goto(`${f.base}/management#tasks`, { waitUntil: "networkidle" });
    assert.equal(await page.locator(".task-card-foot, .task-card .thread-status").count(), 0);
    await page.locator("[data-task-open]").first().click();
    assert.equal(await page.locator("#advance-stage, #detail-route, #task-progress").count(), 3);
    assert.equal(await page.locator('[data-detail-platform][aria-pressed=true]').getAttribute("data-detail-platform"), "home-android");
    assert.match(await page.locator(".detail-context").innerText(), /Neewer Home/);
    assert.equal(await page.getByRole("button", { name: "测试报告", exact: true }).isDisabled(), true, "no report or eligible platform means the summary shortcut is disabled");
    await mkdir(".artifacts/platform-workflow", { recursive: true });
    await page.screenshot({ path: ".artifacts/platform-workflow/overview.png" });
    const frame = () => page.locator(".evidence-dialog, .detail-footer").evaluateAll(nodes => nodes.map(node => { const { x, y, width, height } = node.getBoundingClientRect(); return { x, y, width, height }; }));
    const initial = await frame();
    const advance = async (targetId: string, next: string) => {
      const [response] = await Promise.all([page.waitForResponse(response => response.url().endsWith("/advance")), page.locator("#advance-stage:enabled").click()]);
      assert.equal(response.status(), 200); assert.equal(response.request().postDataJSON().targetId, targetId);
      const saved = await response.json(); assert.equal(saved.targetProgress[targetId].releaseState ?? saved.targetProgress[targetId].currentProgress, next);
      await page.locator("#advance-stage[aria-busy=false]").waitFor();
    };
    for (const targetId of ["home-android", "home-ios"]) {
      await page.locator(`[data-detail-platform="${targetId}"]`).click();
      assert.deepEqual(await frame(), initial);
      await advance(targetId, "test-ready"); await advance(targetId, "test-running");
      for (const next of ["pre-release-running", "install-running", "report-preparation"]) {
        assert.equal(await page.locator("#advance-stage").isDisabled(), true);
        await page.locator("#task-progress-status-select > button").click();
        await page.getByRole("option", { name: "已完成", exact: true }).click();
        await page.locator("#save-state").click(); await page.locator("#advance-stage:enabled").waitFor();
        await advance(targetId, next);
      }
      assert.equal(generates, 0, "stage advancement must not prematurely create individual reports");
      assert.equal(await page.locator("#task-report-entry").count(), 1, "the report entry remains task-wide and independent of the selected platform");
      assert.equal(await page.locator("#advance-stage").isDisabled(), true);
      await page.screenshot({ path: `.artifacts/platform-workflow/${targetId}.png` });
      await page.locator("#detail-execute-tab").click();
      await page.locator("#task-report-entry:enabled").waitFor();
    }
    const beforeGeneration = await frame();
    const [reportPage] = await Promise.all([context.waitForEvent("page"), page.locator("#task-report-entry:enabled").click()]);
    await reportPage.locator(".rw-generate:enabled").waitFor();
    assert.equal(await reportPage.locator(".rw-targets input:checked").count(), 2, "unfinished Server is not eligible");
    assert.equal(await reportPage.locator('input[value="home-server"]').isDisabled(), true);
    await reportPage.locator(".rw-generate").click();
    await reportPage.locator("[data-report-submit]:enabled").waitFor();
    assert.deepEqual(await frame(), beforeGeneration);
    assert.equal(generates, 1);
    const report = (await f.reports.findLatestReport(task.id))!;
    assert.deepEqual(report.targetIds, ["home-android", "home-ios"]);
    assert.equal(report.model.platformResults.length, 2);
    for (const width of [1366, 390, 320]) {
      await page.setViewportSize({ width, height: 900 });
      for (const theme of ["paper", "blueprint", "ocean", "amber"]) {
        await page.evaluate(value => document.documentElement.dataset.theme = value, theme);
        assert.equal(await page.locator(".evidence-dialog").evaluate(el => el.scrollWidth <= el.clientWidth), true, `${width}/${theme}`);
        assert.equal(await page.locator(".detail-footer").evaluate(el => el.scrollWidth <= el.clientWidth), true);
      }
      await page.screenshot({ path: `.artifacts/platform-workflow/report-scope-${width}.png` });
    }
    await page.setViewportSize({ width: 1366, height: 900 });
    await reportPage.locator("[data-report-submit]:enabled").click();
    await reportPage.locator("#sign-test-report:enabled").click(); await holdReportSignature(reportPage);
    await reportPage.locator("#report-conclusion .rd-seal").waitFor(); await reportPage.close();
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    for (const targetId of ["home-ios", "home-android"]) {
      await page.locator(`[data-detail-platform="${targetId}"]`).click();
      await page.waitForFunction(() => document.querySelector("#advance-stage")?.textContent?.endsWith("确认已上线"));
      await page.locator("#advance-stage").hover();
      assert.equal(await page.locator("#detail-feedback").isVisible(), false, "advance state is represented by the button without a floating prompt");
      await advance(targetId, "launched");
      await page.locator("#advance-stage").hover();
      assert.equal(await page.locator("#detail-feedback").isVisible(), false, "launched state does not create a floating prompt");
      await page.locator("#detail-execute-tab").click();
    }
    assert.equal((await f.read(task.id)).targetProgress!["home-server"]!.currentProgress, "to-submit");
    assert.equal((await f.reports.findLatestReport(task.id))?.signatures?.length, 1);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); await f.close(); }
});
