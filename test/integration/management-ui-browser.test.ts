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
      await mkdir(".artifacts/frontend-after-2026-11-21", { recursive: true });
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
          assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--paper")), paper);
          assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${view} at ${width}px overflows`);
          await page.screenshot({ path: `.artifacts/frontend-after-2026-11-21/${view}-${width}.png`, fullPage: true });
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
});
