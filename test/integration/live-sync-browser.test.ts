import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { it } from "node:test";
import { chromium, type Page } from "playwright-core";
import { releaseFlowHttp, flowActor } from "../helpers/release-flow-http.js";
import { fulfillFrontend } from "../helpers/frontend-route.js";

const executablePath = [chromium.executablePath(), "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "/usr/bin/chromium"].find(existsSync);

it("synchronizes two browsers without replacing drafts, jumping order or moving controls", { skip: !executablePath }, async () => {
  const f = await releaseFlowHttp(), task = await f.create(undefined, "同步任务一"), second = await f.create(undefined, "同步任务二");
  const browser = await chromium.launch({ executablePath, headless: true });
  const errors: string[] = [];
  const open = async () => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" }); page.setDefaultTimeout(8000);
    page.on("pageerror", error => errors.push(error.message));
    await page.route("**/*", async route => {
      if (new URL(route.request().url()).pathname === "/api/v1/auth/me") { const user = flowActor(); return route.fulfill({ json: { user, permissions: user.permissions, groups: [] } }); }
      if (!await fulfillFrontend(route)) await route.continue();
    });
    await page.goto(`${f.base}/management#tasks`, { waitUntil: "domcontentloaded" });
    await page.locator(".platform-sync-status[data-state=live]").waitFor(); await page.locator(`[data-task-open="${task.id}"]`).waitFor();
    return page;
  };
  const openRequirement = async (page: Page) => { await page.locator(`[data-task-open="${task.id}"]`).click(); await page.getByRole("tab", { name: /需求内容/ }).click(); await page.locator("#requirement-summary").waitFor(); };
  try {
    const reader = await open(), writer = await open();
    const order = () => reader.locator(".task-card").evaluateAll(nodes => nodes.map(node => node.getAttribute("data-task-id")));
    const before = await order();
    await writer.evaluate(async ({ projectId, ids }) => { await fetch("/api/v1/management/tasks/order", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ projectId, ids }) }); }, { projectId: f.project.id, ids: [second.id, task.id] });
    await reader.getByRole("button", { name: "应用列表更新" }).waitFor(); assert.deepEqual(await order(), before);
    await reader.getByRole("button", { name: "应用列表更新" }).click();
    await reader.waitForFunction(id => document.querySelector(".task-card")?.getAttribute("data-task-id") === id, second.id);
    const handle = reader.locator(`[data-task-id="${task.id}"] .task-sort-handle`);
    await handle.dispatchEvent("dragstart", { dataTransfer: await reader.evaluateHandle(() => new DataTransfer()) });
    await f.update(second.id, { title: "拖动期间的远端修改" });
    await writer.getByRole("button", { name: "拖动期间的远端修改", exact: true }).waitFor();
    assert.equal(await reader.getByRole("button", { name: "拖动期间的远端修改", exact: true }).count(), 0);
    await handle.dispatchEvent("dragend");
    await reader.getByRole("button", { name: "拖动期间的远端修改", exact: true }).waitFor();
    await openRequirement(reader); await openRequirement(writer);
    const box = reader.locator("#requirement-summary"), save = reader.locator("#save-state");
    await box.fill("我的未保存草稿"); await box.focus();
    const controlFrame = await save.boundingBox();
    await writer.locator("#requirement-summary").fill("另一位管理员保存的需求"); await writer.locator("#save-state").click();
    await reader.getByRole("button", { name: "任务状态：有新修改", exact: true }).waitFor();
    assert.equal(await box.inputValue(), "我的未保存草稿"); assert.equal(await box.evaluate(node => node === document.activeElement), true);
    assert.deepEqual(await save.boundingBox(), controlFrame);
    await mkdir(".artifacts/live-sync", { recursive: true });
    await reader.screenshot({ path: ".artifacts/live-sync/conflict-desktop.png" });
    await reader.setViewportSize({ width: 390, height: 844 });
    await reader.screenshot({ path: ".artifacts/live-sync/conflict-mobile.png" });
    assert.equal(await reader.locator(".evidence-dialog").evaluate(node => node.scrollWidth <= node.clientWidth), true);
    await reader.setViewportSize({ width: 1440, height: 900 });
    assert.equal((await f.read(task.id)).requirement?.summary, "另一位管理员保存的需求");
    const [conflict] = await Promise.all([reader.waitForResponse(response => response.url().endsWith(`/tasks/${task.id}`) && response.request().method() === "PATCH"), save.click()]);
    assert.equal(conflict.status(), 400); assert.equal(await box.inputValue(), "我的未保存草稿");
    await reader.getByRole("button", { name: "任务状态：有新修改", exact: true }).click();
    await reader.getByRole("button", { name: "载入最新", exact: true }).click();
    await reader.getByRole("button", { name: "放弃并载入", exact: true }).click();
    await reader.waitForFunction(() => (document.querySelector("#requirement-summary") as HTMLTextAreaElement)?.value === "另一位管理员保存的需求");
    await writer.locator("#requirement-summary").fill("第三次更新"); await writer.locator("#save-state").click();
    await reader.waitForFunction(() => (document.querySelector("#requirement-summary") as HTMLTextAreaElement)?.value === "第三次更新");
    assert.deepEqual(await save.boundingBox(), controlFrame);
    await box.fill("删除后也要保留的草稿");
    await f.raw(`/api/v1/management/tasks/${task.id}`, "DELETE");
    await reader.getByRole("button", { name: "任务状态：已删除", exact: true }).waitFor();
    assert.equal(await box.inputValue(), "删除后也要保留的草稿"); assert.equal(await save.isDisabled(), true);
    await mkdir(".artifacts/live-sync", { recursive: true });
    await reader.screenshot({ path: ".artifacts/live-sync/deleted-draft.png" });
    assert.deepEqual(errors, []);
  } finally { await browser.close(); await f.close(); }
});

it("falls back to quiet polling when SSE is unavailable and resumes from offline", { skip: !executablePath }, async () => {
  const f = await releaseFlowHttp(), task = await f.create(undefined, "轮询任务");
  const browser = await chromium.launch({ executablePath, headless: true });
  const page = await browser.newPage({ viewport: { width: 1366, height: 768 } }); page.setDefaultTimeout(8000);
  let reads = 0;
  try {
    await page.route("**/*", async route => {
      const path = new URL(route.request().url()).pathname;
      if (path === "/api/v1/auth/me") { const user = flowActor(); return route.fulfill({ json: { user, permissions: user.permissions, groups: [] } }); }
      if (path === "/api/v1/management/events") return route.fulfill({ status: 503, body: "unavailable" });
      if (path === "/api/v1/management/board") reads++;
      if (!await fulfillFrontend(route)) await route.continue();
    });
    await page.clock.install();
    await page.goto(`${f.base}/management#tasks`, { waitUntil: "domcontentloaded" });
    await page.locator(`[data-task-open="${task.id}"]`).waitFor();
    await f.update(task.id, { title: "轮询已同步" }); await page.clock.fastForward(15000);
    await page.getByRole("button", { name: "轮询已同步", exact: true }).waitFor();
    assert.equal(await page.locator("#refresh").getAttribute("aria-busy"), null);
    await page.context().setOffline(true); await page.locator(".platform-sync-status[data-state=offline]").waitFor();
    const before = reads; await page.clock.fastForward(60000); assert.equal(reads, before);
    await f.update(task.id, { title: "恢复联网已同步" }); await page.context().setOffline(false); await page.clock.fastForward(1);
    await page.getByRole("button", { name: "恢复联网已同步", exact: true }).waitFor();
  } finally { await browser.close(); await f.close(); }
});
