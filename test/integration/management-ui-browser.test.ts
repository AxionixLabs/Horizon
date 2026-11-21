import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { after, before, describe, it } from "node:test";
import { chromium, type Browser } from "playwright-core";
import { createRelayApplication } from "../../src/application.js";
import { createRelayServer } from "../../src/server.js";
import { createManagementUiModule } from "../../src/management-ui/module.js";
import { createReleaseTestingModule } from "../../src/release-testing/module.js";
import { InMemoryReleaseTestingRepository } from "../../src/release-testing/repository.js";
import { ReleaseTestingService } from "../../src/release-testing/service.js";
import { qaAppConfig } from "../helpers/qa-snapshot-fixture.js";

const executablePath = [chromium.executablePath(), "C:/Program Files/Google/Chrome/Application/chrome.exe", "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "/usr/bin/chromium", "/usr/bin/google-chrome"].find(existsSync);

describe("integrated management platform", { skip: !executablePath }, () => {
  let browser: Browser;
  before(async () => { browser = await chromium.launch({ headless: true, executablePath }); });
  after(async () => { await browser?.close(); });

  async function fixture(empty = false) {
    const repository = new InMemoryReleaseTestingRepository();
    const service = new ReleaseTestingService(repository);
    if (!empty) {
      await service.saveTargets([
        { id: "home-ios", name: "Neewer Home", platform: "ios", kind: "app", enabled: true },
        { id: "home-android", name: "Neewer Home", platform: "android", kind: "app", enabled: true },
        { id: "studio-windows", name: "Neewer Studio", platform: "windows", kind: "pc", enabled: true },
      ]);
      const home = (await service.board()).projects.find(project => project.name === "Neewer Home")!;
      for (const title of ["连接稳定性回归", "登录与房间设置回归", "灯带场景控制验证"]) await service.createCandidate({ projectId: home.id, title, owner: "测试主责", linkedTargets: home.targets });
    }
    const app = createRelayApplication([createManagementUiModule(), createReleaseTestingModule(repository)]);
    const server = createRelayServer(qaAppConfig, app);
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, locale: "zh-CN", reducedMotion: "reduce" });
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    page.setDefaultNavigationTimeout(30000);
    const errors: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
    return { page, base, context, service, errors, async close() { await context.close(); server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); await app.dispose(); } };
  }

  it("keeps one shell and mounted workbench across navigation, history, aliases and reload", async () => {
    const f = await fixture();
    try {
      const { page, base } = f;
      await page.goto(base + "/management", { waitUntil: "networkidle" });
      assert.equal(await page.locator("#home-title").isVisible(), true);
      assert.equal(await page.locator(".platform-workbench").count(), 0);
      const toggle = page.getByRole("button", { name: "展开侧边栏" });
      await toggle.click();
      await page.locator('.platform-sidebar a[href="#tasks"]').click();
      await page.locator("[data-task-open]").first().waitFor();
      await page.locator(".platform-workbench").evaluate(node => { (node as HTMLElement).dataset.marker = "mounted-once"; });
      const frame = await page.locator(".platform-sidebar").boundingBox();
      for (let i = 0; i < 3; i++) {
        await page.locator('.platform-sidebar a[href="#settings"]').click();
        await page.locator("#settings-personnel").waitFor({ state: "visible" });
        assert.equal(await page.getByRole("button", { name: "折叠侧边栏" }).count(), 1);
        assert.deepEqual(await page.locator(".platform-sidebar").boundingBox(), frame);
        await page.locator('.platform-sidebar a[href="#tasks"]').click();
      }
      assert.equal(await page.locator(".platform-workbench").getAttribute("data-marker"), "mounted-once");
      await page.goBack();
      assert.equal(await page.locator('.platform-sidebar a[aria-current="page"]').getAttribute("href"), "#settings");
      await page.goForward();
      assert.equal(await page.locator('.platform-sidebar a[aria-current="page"]').getAttribute("href"), "#tasks");
      await page.reload({ waitUntil: "networkidle" });
      assert.equal(await page.getByRole("button", { name: "展开侧边栏" }).count(), 1);
      await page.goto(base + "/management?view=settings", { waitUntil: "networkidle" });
      assert.equal(await page.locator("#settings-personnel").isVisible(), true);
      assert.deepEqual(f.errors, []);
    } finally { await f.close(); }
  });

  it("persists actual task/project drag order and platform inspection never advances or reorders tasks", async () => {
    const f = await fixture();
    try {
      const { page, base, service } = f;
      await page.goto(base + "/management#tasks", { waitUntil: "networkidle" });
      const original = (await service.board()).candidates.map(task => task.id);
      await page.locator(`[data-task-id="${original[2]}"]`).dragTo(page.locator(`[data-task-id="${original[0]}"]`));
      await page.waitForFunction(id => document.querySelector("[data-task-id]")?.getAttribute("data-task-id") === id, original[2]);
      const sorted = (await service.board()).candidates.map(task => task.id);
      assert.deepEqual(sorted, [original[2], original[0], original[1]]);
      const progress = (await service.board()).candidates.map(task => [task.id, task.currentProgress]);
      await page.locator("[data-platform-focus]").first().click();
      await page.locator("#evidence-modal").waitFor({ state: "visible" });
      assert.deepEqual((await service.board()).candidates.map(task => [task.id, task.currentProgress]), progress);
      await page.locator("#close-evidence").click();
      assert.deepEqual(await page.locator("[data-task-id]").evaluateAll(nodes => nodes.map(node => node.getAttribute("data-task-id"))), sorted);
      await page.locator('[data-project-drag="Neewer Studio"]').dragTo(page.locator('[data-project-drag="Neewer Home"]'));
      await page.waitForFunction(() => document.querySelector("[data-project-drag]")?.getAttribute("data-project-drag") === "Neewer Studio");
      assert.equal((await service.board()).projects[0]?.name, "Neewer Studio");
      await page.reload({ waitUntil: "networkidle" });
      assert.equal(await page.locator("[data-project-drag]").first().getAttribute("data-project-drag"), "Neewer Studio");
      await page.locator('[data-project-filter="Neewer Home"]').click();
      assert.deepEqual(await page.locator("[data-task-id]").evaluateAll(nodes => nodes.map(node => node.getAttribute("data-task-id"))), sorted);
      assert.deepEqual(f.errors, []);
    } finally { await f.close(); }
  });

  it("shares themes and captures responsive layouts without horizontal overflow", async () => {
    const f = await fixture();
    try {
      const { page, base } = f;
      await mkdir(".artifacts/frontend-phase2-2026-11-21", { recursive: true });
      await page.goto(base + "/management", { waitUntil: "networkidle" });
      await page.locator(".platform-theme > button").click();
      await page.getByRole("button", { name: "港湾蓝图", exact: true }).click();
      const paper = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--paper"));
      assert.equal(paper, "#edf3f6");
      for (const width of [1440, 1024, 390]) {
        await page.setViewportSize({ width, height: 1000 });
        for (const view of ["home", "tasks", "settings"]) {
          await page.evaluate(view => { location.hash = view; }, view);
          await page.waitForFunction(view => document.querySelector(".platform-shell")?.getAttribute("data-view") === view, view);
          if (view === "settings") await page.locator("#settings-platform").waitFor({ state: "visible" });
          if (view === "tasks") await page.locator(".react-task-board #thread-grid").waitFor({ state: "visible" });
          assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--paper")), paper);
          assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${view} at ${width}px overflows`);
          await page.screenshot({ path: `.artifacts/frontend-phase2-2026-11-21/${view}-${width}.png`, fullPage: true });
        }
      }
      await page.reload({ waitUntil: "networkidle" });
      assert.equal(await page.locator(".platform-theme > button").textContent(), "港湾蓝图");
      assert.deepEqual(f.errors, []);
    } finally { await f.close(); }
  });

  it("recovers initial fetch failures and requires a project before opening a new task", async () => {
    const f = await fixture(true);
    try {
      const { page, base } = f;
      await page.route("**/api/v1/management/board", route => route.fulfill({ status: 200, json: { invalid: true } }), { times: 1 });
      await page.goto(base + "/management", { waitUntil: "networkidle" });
      assert.equal(await page.getByRole("heading", { name: "暂时无法读取工作空间" }).isVisible(), true);
      await page.getByRole("button", { name: "重试", exact: true }).click();
      await page.locator("#home-title").waitFor();
      await page.locator('.platform-sidebar a[href="#tasks"]').click();
      await page.locator(".platform-workbench").waitFor();
      await page.locator("#new-candidate").click();
      await page.locator("#notice").waitFor({ state: "visible" });
      assert.match(await page.locator("#notice").innerText(), /需要新建项目/);
      assert.equal(await page.locator("#modal").isVisible(), false);
      assert.deepEqual(f.errors, []);
    } finally { await f.close(); }
  });

  it("loads once and preserves project identity, card DOM and keyboard focus through rename and sorting", async () => {
    const f = await fixture();
    try {
      const { page, base, service } = f;
      const studio = (await service.board()).projects.find(project => project.name === "Neewer Studio")!;
      const task = await service.createCandidate({ projectId: studio.id, title: "独立项目回归", owner: "主责", linkedTargets: studio.targets });
      let boardReads = 0, orderWrites = 0;
      page.on("request", request => { if (request.url().endsWith("/management/board")) boardReads++; if (request.url().endsWith("/order")) orderWrites++; });
      await page.goto(base + "/management#tasks", { waitUntil: "networkidle" });
      assert.equal(boardReads, 1, "mounting the legacy dialogs must not fetch the board again");
      const original = (await service.board()).candidates.filter(value => value.projectId !== studio.id).map(value => value.id);
      const last = page.locator(`[data-task-id="${original[2]}"]`);
      await last.evaluate(node => { (node as HTMLElement).dataset.identity = "preserved"; });
      const handle = last.locator(".task-sort-handle");
      await handle.focus();
      await handle.press("Alt+ArrowUp");
      await page.waitForFunction(id => document.querySelectorAll("[data-task-id]")[1]?.getAttribute("data-task-id") === id, original[2]);
      assert.equal(await last.getAttribute("data-identity"), "preserved");
      assert.equal(await handle.evaluate(node => node === document.activeElement), true);
      await page.locator('[data-project-filter="Neewer Studio"]').click();
      await page.locator(`[data-task-id="${task.id}"]`).evaluate(node => { (node as HTMLElement).dataset.identity = "rename-survives"; });
      await page.locator('.platform-sidebar a[href="#settings"]').click();
      await page.locator(`[data-project-rename="${studio.id}"]`).click();
      await page.getByRole("textbox", { name: "输入项目名称" }).fill("Studio 新名称");
      await page.getByRole("textbox", { name: "输入项目名称" }).press("Enter");
      await page.locator(`[data-project-rename="${studio.id}"]`).filter({ hasText: "Studio 新名称" }).waitFor();
      await page.locator('.platform-sidebar a[href="#tasks"]').click();
      assert.equal(await page.locator("#project-workspace-title").innerText(), "Studio 新名称");
      assert.equal(await page.locator(`[data-task-id="${task.id}"]`).getAttribute("data-identity"), "rename-survives");
      const project = page.locator(`[data-project-filter][data-project-id="${studio.id}"]`);
      await project.waitFor({ state: "visible" });
      await project.focus();
      await project.press("Alt+ArrowUp");
      await page.waitForFunction(id => document.querySelector("[data-project-filter]")?.getAttribute("data-project-id") === id, studio.id);
      assert.equal(await page.locator("#project-workspace-title").innerText(), "Studio 新名称");
      assert.equal(await project.evaluate(node => node === document.activeElement), true);
      assert.equal(orderWrites, 2);
      await project.press("Alt+ArrowUp"); // First item cannot move further up.
      assert.equal(orderWrites, 2);
      await page.locator('.platform-sidebar a[href="#settings"]').click();
      await page.locator("#settings-platform").waitFor({ state: "visible" });
      assert.equal(await page.locator("[data-group-drag]").first().getAttribute("data-group-drag"), "Studio 新名称");
      assert.deepEqual(f.errors, []);
    } finally { await f.close(); }
  });

  it("recovers a stale complete-set rejection and prevents duplicate sorting while saving", async () => {
    const f = await fixture();
    try {
      const { page, base, service } = f;
      await page.goto(base + "/management#tasks", { waitUntil: "networkidle" });
      const before = await service.board(), home = before.projects.find(project => project.name === "Neewer Home")!;
      const ids = before.candidates.map(task => task.id);
      const added = await service.createCandidate({ projectId: home.id, title: "其他窗口新建", owner: "主责", linkedTargets: home.targets });
      await page.locator(`[data-task-id="${ids[2]}"]`).dragTo(page.locator(`[data-task-id="${ids[0]}"]`));
      await page.waitForFunction(() => document.querySelector("#notice")?.textContent?.includes("任务排序必须"));
      assert.deepEqual((await service.board()).candidates.map(task => task.id), [...ids, added.id]);
      assert.equal(await page.locator("[data-task-id]").count(), 4);
      let release!: () => void;
      const gate = new Promise<void>(resolve => { release = resolve; });
      const writes: { projectId: string; ids: string[] }[] = [];
      await page.route("**/api/v1/management/tasks/order", async route => { writes.push(route.request().postDataJSON()); await gate; await route.continue(); });
      const last = page.locator(`[data-task-id="${added.id}"]`);
      await last.dragTo(page.locator(`[data-task-id="${ids[0]}"]`));
      await page.waitForFunction(() => document.querySelector("#execution")?.getAttribute("aria-busy") === "true");
      await last.locator(".task-sort-handle").press("Alt+ArrowUp");
      assert.equal(writes.length, 1);
      assert.deepEqual(writes[0], { projectId: home.id, ids: [added.id, ...ids] });
      release();
      await page.waitForFunction(id => document.querySelector("[data-task-id]")?.getAttribute("data-task-id") === id, added.id);
      assert.deepEqual((await service.board()).candidates.map(task => task.id), [added.id, ...ids]);
      const transfer = await page.evaluateHandle(() => new DataTransfer());
      await last.dispatchEvent("drop", { dataTransfer: transfer }); // External drags have no trusted source.
      assert.equal(writes.length, 1);
      await transfer.dispose();
      assert.ok(f.errors.every(error => /400 \(Bad Request\)/.test(error)), f.errors.join("\n"));
    } finally { await f.close(); }
  });

  it("supports click sorting and distinguishes saved order from a failed board refresh", async () => {
    const f = await fixture();
    try {
      const { page, base, service } = f;
      await page.goto(base + "/management#tasks", { waitUntil: "networkidle" });
      const ids = (await service.board()).candidates.map(task => task.id);
      await page.route("**/api/v1/management/board", route => route.fulfill({ json: { invalid: true } }), { times: 1 });
      const last = page.locator(`[data-task-id="${ids[2]}"]`);
      await last.locator(".task-sort-handle").click();
      await last.getByRole("button", { name: "上移", exact: true }).click();
      await page.waitForFunction(() => document.querySelector("#notice")?.textContent?.includes("顺序已保存，列表暂未刷新"));
      const sorted = [ids[0], ids[2], ids[1]];
      assert.deepEqual((await service.board()).candidates.map(task => task.id), sorted);
      assert.deepEqual(await page.locator("[data-task-id]").evaluateAll(nodes => nodes.map(node => node.getAttribute("data-task-id"))), ids);
      await page.locator("#refresh").click();
      await page.waitForFunction(id => document.querySelectorAll("[data-task-id]")[1]?.getAttribute("data-task-id") === id, ids[2]);
      assert.deepEqual(f.errors, []);
    } finally { await f.close(); }
  });

  it("keeps confirmation above the page, traps focus and restores the underlying unsaved detail on Escape", async () => {
    const f = await fixture();
    try {
      const { page, base } = f;
      await page.goto(base + "/management#tasks", { waitUntil: "networkidle" });
      await page.locator("[data-task-open]").first().click();
      await page.locator("#task-blockers").fill("取消确认后保留的草稿");
      const frame = await page.locator("#app-shell").boundingBox();
      await page.locator("#close-evidence").click();
      await page.locator("#confirm").waitFor({ state: "visible" });
      assert.equal(await page.locator("#confirm").count(), 1);
      assert.equal(await page.evaluate(() => document.activeElement?.id), "confirm-cancel");
      assert.equal(await page.locator(".platform-overlays").evaluate((node: HTMLElement) => node.inert), true);
      assert.deepEqual(await page.locator("#app-shell").boundingBox(), frame);
      await page.keyboard.press("Shift+Tab");
      assert.equal(await page.evaluate(() => document.activeElement?.id), "confirm-accept");
      await page.keyboard.press("Tab");
      assert.equal(await page.evaluate(() => document.activeElement?.id), "confirm-cancel");
      await page.keyboard.press("Escape");
      await page.locator("#confirm").waitFor({ state: "hidden" });
      assert.equal(await page.locator("#evidence-modal").isVisible(), true);
      assert.equal(await page.locator("#task-blockers").inputValue(), "取消确认后保留的草稿");
      assert.equal(await page.evaluate(() => document.activeElement?.id), "close-evidence");
      assert.equal(await page.locator(".platform-overlays").evaluate((node: HTMLElement) => node.inert), false);
      assert.equal(await page.locator("#app-shell").evaluate((node: HTMLElement) => node.inert), true);
      await page.locator("#close-evidence").click();
      await page.locator("#confirm-accept").click();
      await page.locator("#evidence-modal").waitFor({ state: "hidden" });
      assert.equal(await page.locator("#app-shell").evaluate((node: HTMLElement) => node.inert), false);
      assert.equal(await page.evaluate(() => document.documentElement.style.overflow), "");
      assert.deepEqual(f.errors, []);
    } finally { await f.close(); }
  });

  it("shares centered feedback across views and dismisses confirmations without unintended writes", async () => {
    const f = await fixture();
    try {
      const { page, base, service } = f;
      await page.goto(base + "/management#settings", { waitUntil: "networkidle" });
      const before = (await service.board()).targets;
      const writes: string[] = [];
      page.on("request", request => { if (request.method() !== "GET") writes.push(request.method() + " " + request.url()); });
      const frame = await page.locator(".platform-sidebar").boundingBox();
      await page.locator("#reset").click();
      await page.locator("#confirm").waitFor({ state: "visible" });
      assert.deepEqual(await page.locator(".platform-sidebar").boundingBox(), frame);
      assert.equal(await page.evaluate(() => !!document.elementFromPoint(10, 200)?.closest("#confirm")), true);
      await page.locator("#confirm").click({ position: { x: 10, y: 10 } });
      await page.locator("#confirm").waitFor({ state: "hidden" });
      assert.deepEqual((await service.board()).targets, before);
      assert.deepEqual(writes, []);
      assert.equal(await page.evaluate(() => document.activeElement?.id), "reset");
      for (const view of ["tasks", "settings", "tasks"]) {
        await page.locator(`.platform-sidebar a[href="#${view}"]`).click();
        await page.locator("#refresh").click();
        await page.waitForFunction(() => document.querySelector("#notice .notice-message")?.textContent === "任务列表已刷新。");
        assert.equal(await page.locator("#notice").count(), 1);
        const rect = await page.locator("#notice").boundingBox();
        const viewport = await page.evaluate(() => ({ width: document.documentElement.getBoundingClientRect().width, height: innerHeight }));
        assert.ok(rect && Math.abs(rect.x + rect.width / 2 - viewport.width / 2) < 1 && Math.abs(rect.y + rect.height / 2 - viewport.height / 2) < 1, JSON.stringify({ rect, viewport }));
        await page.getByRole("button", { name: "关闭提示" }).click();
        await page.locator("#notice").waitFor({ state: "hidden" });
      }
      // Server-provided messages remain text, including markup-looking payloads.
      await page.route("**/api/v1/management/board", route => route.fulfill({ status: 409, json: { error: "<img src=x onerror=alert(1)> 暂不可读取" } }), { times: 1 });
      await page.locator("#refresh").click();
      await page.waitForFunction(() => document.querySelector("#notice")?.getAttribute("data-kind") === "error");
      assert.match(await page.locator("#notice").innerText(), /<img src=x onerror=alert\(1\)>/);
      assert.equal(await page.locator("#notice img").count(), 0);
      assert.equal(await page.locator("#notice").getAttribute("role"), "alert");
      assert.ok(f.errors.every(error => /409 \(Conflict\)/.test(error)), f.errors.join("\n"));
    } finally { await f.close(); }
  });

  it("replaces stale notice timers and pauses dismissal while reading or using the close button", async () => {
    const f = await fixture();
    try {
      const { page, base } = f;
      await page.goto(base + "/management#tasks", { waitUntil: "networkidle" });
      await page.clock.install();
      const refresh = async () => {
        const response = page.waitForResponse("**/api/v1/management/board");
        await page.locator("#refresh").click();
        await response;
        await page.locator("#notice").waitFor({ state: "visible" });
        await page.waitForFunction(() => !(document.querySelector("#refresh") as HTMLButtonElement)?.disabled);
      };
      await refresh();
      await page.clock.runFor(3000);
      await refresh();
      await page.clock.runFor(2000);
      assert.equal(await page.locator("#notice").isVisible(), true);
      await page.locator("#notice").hover();
      await page.clock.runFor(5000);
      assert.equal(await page.locator("#notice").isVisible(), true);
      await page.locator(".notice-close").focus();
      await page.mouse.move(1, 1);
      await page.clock.runFor(5000);
      assert.equal(await page.locator("#notice").isVisible(), true);
      await page.locator("#refresh").focus();
      await page.clock.runFor(4300);
      await page.locator("#notice").waitFor({ state: "hidden" });
      assert.deepEqual(f.errors, []);
    } finally { await f.close(); }
  });
});
