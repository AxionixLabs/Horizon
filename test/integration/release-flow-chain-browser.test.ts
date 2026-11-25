import assert from "node:assert/strict";
import test from "node:test";
import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { chromium } from "playwright-core";
import { flowActor, releaseFlowHttp } from "../helpers/release-flow-http.js";
import { fulfillFrontend } from "../helpers/frontend-route.js";

const executablePath = [chromium.executablePath(), "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "C:/Program Files/Google/Chrome/Application/chrome.exe", "/usr/bin/chromium"].find(existsSync);

test("browser walks three platforms through every stage, refreshes the frozen report, dual signs and confirms online", { skip: !executablePath }, async () => {
  const f = await releaseFlowHttp();
  const task = await f.create();
  const browser = await chromium.launch({ executablePath, headless: true });
  try {
    const context = await browser.newContext({ viewport: { width: 1366, height: 900 }, reducedMotion: "reduce" });
    const page = await context.newPage();
    const errors: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    let actor = "root";
    await context.setExtraHTTPHeaders({ "x-test-actor": actor });
    await context.route("**/*", async route => {
      if (new URL(route.request().url()).pathname === "/api/v1/auth/me") {
        const user = flowActor(actor);
        return route.fulfill({ json: { user, permissions: user.permissions, groups: [] } });
      }
      if (!await fulfillFrontend(route)) await route.continue();
    });
    const open = async () => {
      await page.goto(`${f.base}/management#tasks`, { waitUntil: "networkidle" });
      await page.reload({ waitUntil: "networkidle" });
      await page.locator("[data-task-open]").first().click();
      await page.locator("#detail-execute-tab").click();
    };
    const advance = async (next: string) => {
      const [response] = await Promise.all([page.waitForResponse(response => response.url().endsWith("/advance")), page.locator("#advance-stage:enabled").click()]);
      assert.equal(response.status(), 200);
      const saved = await response.json();
      assert.equal(saved.releaseState ?? saved.currentProgress, next);
      await page.waitForFunction(() => !document.querySelector("#detail-feedback")?.textContent?.includes("推进中"));
    };
    await open();
    assert.equal(await page.locator("#task-progress-select > button").isDisabled(), true);
    await advance("test-ready");
    await advance("test-running");
    for (const next of ["pre-release-running", "install-running", "pending-signature"]) {
      for (let index = 0; index < 3; index++) {
        await page.locator(".detail-summary-target-switcher button").nth(index).click();
        assert.equal(await page.locator("#advance-stage").isDisabled(), true);
        await page.locator("#task-progress-status-select > button").click();
        await page.getByRole("option", { name: "已完成", exact: true }).click();
        const [response] = await Promise.all([page.waitForResponse(response => response.request().method() === "PATCH" && response.url().endsWith(`/tasks/${task.id}`)), page.locator("#save-state").click()]);
        assert.equal(response.status(), 200);
        assert.equal(Object.hasOwn(response.request().postDataJSON(), "progress"), false);
        await page.waitForFunction(() => document.querySelector("#detail-feedback")?.textContent === "任务状态已保存");
        assert.equal(await page.locator("#advance-stage").isDisabled(), index !== 2);
      }
      await advance(next);
    }
    await page.waitForFunction(() => document.querySelector("#task-report-entry")?.textContent?.includes("查看并签发"));
    const report = (await f.reports.findLatestReport(task.id))!;
    assert.equal(report.model.platformResults.length, 3);
    await page.reload({ waitUntil: "networkidle" });
    await page.locator("[data-task-open]").first().click();
    await page.locator("#task-report-entry").click();
    await page.locator("#sign-test-report:enabled").click();
    await page.getByRole("button", { name: "确认签发", exact: true }).click();
    await page.waitForFunction(() => document.querySelector("#sign-test-report")?.textContent === "你已签发");
    actor = "admin";
    await context.setExtraHTTPHeaders({ "x-test-actor": actor });
    await open();
    assert.equal(await page.locator("#advance-stage").isDisabled(), true);
    await page.locator("#task-report-entry").click();
    await page.locator("#sign-test-report:enabled").click();
    await page.getByRole("button", { name: "确认签发", exact: true }).click();
    await page.locator("#report-seal").waitFor();
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "返回任务", exact: true }).click();
    await page.waitForFunction(() => document.querySelector("#advance-stage")?.textContent === "确认已上线");
    await mkdir(".artifacts/release-chain", { recursive: true });
    await page.screenshot({ path: ".artifacts/release-chain/pending-release.png" });
    await advance("launched");
    assert.equal((await f.read(task.id)).releaseState, "launched");
    await page.screenshot({ path: ".artifacts/release-chain/online.png" });
    assert.equal(await page.locator("#advance-stage").isDisabled(), true);
    assert.equal((await f.reports.findLatestReport(task.id))?.signatures?.length, 2);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); await f.close(); }
});
