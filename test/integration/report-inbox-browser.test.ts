import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import test from "node:test";
import { chromium } from "playwright-core";
import { ReleaseTestingService } from "../../src/release-testing/service.js";
import { fulfillFrontend } from "../helpers/frontend-route.js";
import { flowActor, releaseFlowHttp } from "../helpers/release-flow-http.js";
import { prepareTaskStage } from "../helpers/release-testing-fixture.js";

const executablePath = [chromium.executablePath(), "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "C:/Program Files/Google/Chrome/Application/chrome.exe", "/usr/bin/chromium"].find(existsSync);

test("signing folder stays independent of the header, preserves geometry and shares current receipts across roles", { skip: !executablePath }, async () => {
  const f = await releaseFlowHttp();
  const browser = await chromium.launch({ executablePath, headless: true });
  try {
    const service = new ReleaseTestingService(f.repository);
    const create = async (title: string) => {
      const task = await f.create(undefined, title);
      await prepareTaskStage(service, task.id, { progress: "release-flow" });
      return task;
    };
    const task = await create("Neewer Studio Tablet 设备连接与多平台协同回归验证");
    await f.update(task.id, { taskType: "测试资源管理" });
    const first = await f.generate(task.id); await f.submit(first.id);
    const split = await create("分平台发布 · 设备控制与固件升级");
    const android = await f.generate(split.id, 201, "root", ["home-android"]); await f.submit(android.id);
    const ios = await f.generate(split.id, 201, "root", ["home-ios"]); await f.submit(ios.id);
    const signedTask = await create("蓝牙连接稳定性与异常恢复");
    const signed = await f.generate(signedTask.id); await f.submit(signed.id); await f.sign(signed.id, "root2");
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, reducedMotion: "reduce" });
    let failInbox = false;
    const errors: string[] = [];
    await context.route("**/*", async route => {
      const path = new URL(route.request().url()).pathname;
      if (path === "/api/v1/auth/me") { const user = flowActor("root2"); return route.fulfill({ json: { user, permissions: user.permissions, groups: [] } }); }
      if (path === "/api/v1/test-reports/inbox" && failInbox) return route.fulfill({ status: 503, json: { error: "读取失败" } });
      if (!await fulfillFrontend(route)) await route.continue();
    });
    const page = await context.newPage();
    page.setDefaultTimeout(12000);
    page.on("pageerror", error => errors.push(error.message));
    await page.goto(`${f.base}/management#tasks`, { waitUntil: "networkidle" });
    const trigger = page.locator(".signoff-trigger");
    const folder = page.locator(".signoff-inbox .signoff-folder");
    const receipt = page.locator(`[data-task-id="${task.id}"] .task-report-indicator`);
    await page.waitForFunction(() => document.querySelector(".signoff-count")?.textContent === "3");
    assert.equal(await receipt.getAttribute("data-state"), "pending-signature");
    assert.equal(await receipt.locator("a").first().getAttribute("href"), `/api/v1/test-reports/${first.id}/page`);
    const positions = () => page.locator(".platform-topbar, .task-hero, .workspace-head, .task-card").evaluateAll(nodes => nodes.map(node => {
      const { x, y, width, height } = node.getBoundingClientRect(); return { x, y, width, height };
    }));
    const before = await positions();
    const headerHeight = await page.locator(`[data-task-id="${task.id}"] .task-card-head`).evaluate(node => node.getBoundingClientRect().height);
    assert.equal(headerHeight, 46, "report indicator shares the existing header row");
    assert.equal(await page.locator(".task-report-receipt").count(), 0, "cards have no report footer");
    await mkdir(".artifacts/signoff-inbox", { recursive: true });
    await page.screenshot({ path: ".artifacts/signoff-inbox/desktop.png", fullPage: true });
    await trigger.click();
    await folder.waitFor({ state: "visible" });
    assert.deepEqual(await positions(), before, "opening the folder never pushes the page");
    assert.equal(await folder.locator("[data-report-receipt]").count(), 3);
    assert.equal(await page.locator(".task-hero-toggle").getAttribute("aria-expanded"), "false");
    await page.keyboard.press("Escape");
    assert.equal(await folder.isVisible(), false);
    assert.equal(await trigger.evaluate(node => node === document.activeElement), true);
    await trigger.click(); await trigger.click();
    assert.equal(await folder.isVisible(), false);
    await trigger.click(); await page.locator(".platform-breadcrumb").click();
    assert.equal(await folder.isVisible(), false);
    await trigger.click(); await page.locator(".platform-theme > button").click();
    assert.equal(await folder.isVisible(), false);
    assert.equal(await page.locator("#platform-themes").isVisible(), true);
    await trigger.click();
    assert.equal(await page.locator("#platform-themes").count(), 0);
    await page.keyboard.press("Escape");
    await page.locator(".task-hero-toggle").click();
    await page.waitForFunction(() => document.querySelector(".task-hero")?.getAttribute("data-collapsed") === "false");
    const expanded = await positions();
    await trigger.click();
    assert.deepEqual(await positions(), expanded, "the expanded star map remains independent of the folder");
    await page.screenshot({ path: ".artifacts/signoff-inbox/expanded-folder.png", fullPage: true });
    failInbox = true;
    await trigger.click(); await trigger.click();
    await folder.locator(".signoff-read-error").waitFor();
    assert.equal(await trigger.locator(".signoff-count").textContent(), "3", "read errors retain the last known count");
    failInbox = false;
    await folder.getByRole("button", { name: "重试" }).click();
    await folder.locator(".signoff-read-error").waitFor({ state: "detached" });
    await page.keyboard.press("Escape");
    await page.locator(".task-hero-toggle").click();
    await page.mouse.move(0, 0);
    const beforeSign = await receipt.boundingBox();
    await f.sign(first.id, "root2");
    // A report opened in another tab refreshes the shared inbox on returning to the workspace.
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await page.waitForFunction(() => document.querySelector(".signoff-count")?.textContent === "2");
    await page.waitForFunction(id => document.querySelector(`[data-task-id="${id}"] .task-report-indicator`)?.getAttribute("data-state") === "signed", task.id);
    assert.deepEqual(await receipt.boundingBox(), beforeSign, "signing keeps the report icon in its existing slot");
    const splitReceipt = page.locator(`[data-task-id="${split.id}"] .task-report-indicator`);
    await splitReceipt.locator(".task-report-indicator-trigger").click();
    assert.equal(await splitReceipt.locator(".signoff-folder:popover-open [data-report-receipt]").count(), 2);
    assert.deepEqual(await splitReceipt.locator("[data-report-receipt]").evaluateAll(nodes => nodes.map(node => node.getAttribute("href")).sort()), [android.id, ios.id].map(id => `/api/v1/test-reports/${id}/page`).sort());
    await page.keyboard.press("Escape");
    await page.locator(".platform-theme > button").click();
    await page.getByRole("button", { name: "深海微光", exact: true }).click();
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 844 });
      await page.evaluate(() => window.scrollTo(0, 0));
      await trigger.click();
      const bounds = await folder.boundingBox();
      assert.ok(bounds && bounds.x >= 0 && bounds.x + bounds.width <= width, "folder stays within the mobile viewport");
      assert.ok(bounds.y >= 0 && bounds.y + bounds.height <= 844, "folder remains reachable vertically");
      const controlBounds = await page.locator(".platform-personal-actions").boundingBox();
      assert.ok(controlBounds && controlBounds.x >= 0 && controlBounds.x + controlBounds.width <= width, "personal controls do not clip at either viewport edge");
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      assert.equal(await page.locator(`[data-task-id="${task.id}"] .task-card-head`).evaluate(node => node.getBoundingClientRect().height), headerHeight, "long task types keep the same header height on small screens");
      if (width === 390) await page.screenshot({ path: ".artifacts/signoff-inbox/mobile-dark.png", fullPage: true });
      await page.keyboard.press("Escape");
    }
    const memberContext = await browser.newContext({ extraHTTPHeaders: { "x-test-actor": "member" } });
    await memberContext.route("**/*", async route => {
      if (new URL(route.request().url()).pathname === "/api/v1/auth/me") { const user = flowActor("member"); return route.fulfill({ json: { user, permissions: user.permissions, groups: [] } }); }
      if (!await fulfillFrontend(route)) await route.continue();
    });
    const memberPage = await memberContext.newPage();
    await memberPage.goto(`${f.base}/management#tasks`, { waitUntil: "networkidle" });
    assert.equal(await memberPage.locator(".signoff-trigger").count(), 0);
    const memberReceipt = memberPage.locator(`[data-task-id="${split.id}"] .task-report-indicator`);
    await memberReceipt.waitFor();
    assert.match(await memberReceipt.locator(".task-report-indicator-trigger").getAttribute("title") ?? "", /等待签发/);
    await memberReceipt.locator(".task-report-indicator-trigger").click();
    assert.equal(await memberReceipt.getByText("审阅报告", { exact: true }).count(), 0);
    assert.deepEqual(errors, []);
    await memberContext.close();
  } finally { await browser.close(); await f.close(); }
});
