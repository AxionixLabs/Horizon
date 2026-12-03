import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { after, before, describe, it } from "node:test";
import { chromium, type Browser, type Page } from "playwright-core";
import { createRelayApplication } from "../../src/application.js";
import { createRelayServer } from "../helpers/authenticated-server.js";
import { createManagementUiModule } from "../../src/management-ui/module.js";
import { createReleaseTestingModule } from "../../src/release-testing/module.js";
import { InMemoryReleaseTestingRepository } from "../../src/release-testing/repository.js";
import { ReleaseTestingService } from "../../src/release-testing/service.js";
import { PROJECT_LOGO_CONFIG } from "../../src/release-testing/project-logos.js";
import { qaAppConfig } from "../helpers/qa-snapshot-fixture.js";
import { listenForBrowser } from "../helpers/browser-server.js";

const executablePath = [chromium.executablePath(), "C:/Program Files/Google/Chrome/Application/chrome.exe", "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "/usr/bin/chromium", "/usr/bin/google-chrome"].find(existsSync);
describe("React platform settings", { skip: !executablePath }, () => {
  let browser: Browser;
  before(async () => { browser = await chromium.launch({ headless: true, executablePath }); });
  after(async () => { await browser?.close(); });
  async function resizeViewport(page: Page, viewport: { width: number; height: number }) {
    await page.setViewportSize(viewport);
    // Chromium can update viewport dimensions before media queries and dvh.
    // Let a full rendering frame finish before measuring responsive layouts.
    await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  }
  async function fixture(width = 1440) {
    const repository = new InMemoryReleaseTestingRepository(), service = new ReleaseTestingService(repository);
    await service.saveTargets([
      { id: "home-ios", name: "Neewer Home", platform: "ios", kind: "app", enabled: true },
      { id: "home-android", name: "Neewer Home", platform: "android", kind: "app", enabled: true },
      { id: "studio-windows", name: "Neewer Studio", platform: "windows", kind: "pc", enabled: true },
    ]);
    const app = createRelayApplication([createManagementUiModule(), createReleaseTestingModule(repository)]), server = createRelayServer(qaAppConfig, app);
    const base = await listenForBrowser(server), context = await browser.newContext({ viewport: { width, height: 1000 }, reducedMotion: "reduce" });
    const page = await context.newPage(); page.setDefaultTimeout(8000);
    const errors: string[] = [], writes: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    page.on("request", request => { if (request.method() !== "GET") writes.push(request.method() + " " + new URL(request.url()).pathname); });
    try {
    await page.goto(base + "/management#settings", { waitUntil: "networkidle" });
    await page.locator("#settings-platform > summary").click();
    // The native toggle event persists expansion asynchronously; callers may reload immediately.
    await page.waitForFunction(() => localStorage.getItem("platform.settings.section.v2.platform") === "expanded");
    } catch (error) {
      await context.close(); server.closeAllConnections();
      await new Promise<void>(resolve => server.close(() => resolve())); await app.dispose();
      throw error;
    }
    return { page, base, context, service, errors, writes, async close() { await context.close(); server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); await app.dispose(); } };
  }

  it("enforces galaxy capacity while allowing existing platforms and keeps the dialog stable", async () => {
    const f = await fixture();
    try {
      for (let i = 2; i < 10; i++) await f.service.createProject({ name: `App ${i}`, business: "app", owner: "QA" });
      for (let i = 0; i < 8; i++) await f.service.createProject({ name: `Efficiency ${i}`, business: "productivity", owner: "QA" });
      const { page } = f;
      await page.reload({ waitUntil: "networkidle" });
      await page.locator("#platform-add").click();
      await page.locator("#target-add-project").fill("New project");
      assert.equal(await page.locator("#target-add-submit").isDisabled(), true);
      assert.match(await page.locator(".target-add-capacity").innerText(), /最多 10 颗/);
      const original = await page.locator("#target-add-modal").boundingBox();
      await page.locator("#target-add-business-select .custom-select-trigger").click();
      assert.equal(await page.locator('#target-add-business-options [data-value="app"]').isDisabled(), true);
      assert.equal(await page.locator('#target-add-business-options [data-value="productivity"]').isDisabled(), true);
      await page.locator('#target-add-business-options [data-value="web"]').click();
      assert.equal(await page.locator("#target-add-submit").isEnabled(), true);
      assert.deepEqual(await page.locator("#target-add-modal").boundingBox(), original);
      await mkdir(".artifacts/galaxy-project-config", { recursive: true });
      for (const width of [1440, 390]) {
        await resizeViewport(page, { width, height: 900 });
        const box = await page.locator("#target-add-modal").boundingBox();
        assert.ok(box && box.x >= 0 && box.x + box.width <= width && box.y >= 0 && box.y + box.height <= 900);
        await page.screenshot({ path: `.artifacts/galaxy-project-config/capacity-${width}.png` });
      }
      await page.locator("#target-add-submit").click();
      await page.locator("#target-add-modal").waitFor({ state: "hidden" });
      const created = (await f.service.board()).projects.find(p => p.name === "New project")!;
      assert.ok(created.planet); assert.equal(created.business, "web");
      await resizeViewport(page, { width: 1440, height: 900 });
      await page.getByRole("button", { name: "为 Neewer Home 新增平台", exact: true }).click();
      await page.locator("#target-add-platform-select .custom-select-trigger").click();
      await page.locator('#target-add-platform-options [data-value="server"]').click();
      assert.equal(await page.locator("#target-add-submit").isEnabled(), true);
      await page.locator("#target-add-submit").click();
      await page.locator("#target-add-modal").waitFor({ state: "hidden" });
      assert.equal((await f.service.board()).projects.filter(p => p.business === "app").length, 10);
      await page.reload({ waitUntil: "networkidle" });
      assert.deepEqual((await f.service.board()).projects.find(p => p.id === created.id)?.planet, created.planet);
      assert.deepEqual(f.errors, []);
    } finally { await f.close(); }
  });

  it("edits existing project personalization with cancel, validation, stable tabs and durable saves", async () => {
    const f = await fixture();
    try {
      const { page } = f, before = (await f.service.board()).projects[0]!;
      const open = () => page.getByRole("button", { name: "配置 Neewer Home 个性配置", exact: true }).click();
      const dialog = page.locator("#project-personalization-modal");
      await open(); await page.getByLabel("星体大小", { exact: true }).fill("25");
      await dialog.getByRole("button", { name: "取消", exact: true }).click();
      assert.deepEqual((await f.service.board()).projects[0]!.planet, before.planet);
      await open(); await page.getByLabel("星体大小", { exact: true }).fill("");
      await page.getByLabel("星体大小", { exact: true }).fill("25");
      await page.getByLabel("轨道距离", { exact: true }).fill("0.64");
      await dialog.getByRole("button", { name: "保存", exact: true }).click();
      await page.getByText("轨道距离与其他星体过近，请至少间隔 0.11", { exact: true }).waitFor();
      assert.deepEqual((await f.service.board()).projects[0]!.planet, before.planet);
      await page.getByLabel("轨道距离", { exact: true }).fill("0.92");
      await page.getByRole("tab", { name: "外观", exact: true }).click();
      await page.getByLabel("星体颜色", { exact: true }).fill("#336699");
      await page.getByRole("tab", { name: "星环", exact: true }).click();
      await page.locator("#personalization-ring-select .custom-select-trigger").click();
      await page.locator('#personalization-ring-options [data-value="double"]').click();
      await page.getByLabel("星环倾角", { exact: true }).fill("30");
      await mkdir(".artifacts/galaxy-project-config", { recursive: true });
      for (const width of [1440, 390, 320]) {
        await resizeViewport(page, { width, height: 850 });
        const bounds = await dialog.boundingBox(), footer = await dialog.locator("footer").boundingBox();
        assert.ok(bounds && bounds.x >= 0 && bounds.x + bounds.width <= width && bounds.y >= 0 && bounds.y + bounds.height <= 850);
        for (const label of ["布局", "外观", "星环"]) {
          await page.getByRole("tab", { name: label, exact: true }).click();
          await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
          assert.deepEqual(await dialog.boundingBox(), bounds); assert.deepEqual(await dialog.locator("footer").boundingBox(), footer);
          assert.equal(await dialog.evaluate(node => node.scrollWidth <= node.clientWidth), true);
          if (width !== 320) await page.screenshot({ path: `.artifacts/galaxy-project-config/personalization-${width}-${label}.png`, animations: "disabled" });
        }
      }
      await page.route("**/api/v1/management/projects/" + before.id, route => route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: "个性配置保存测试失败" }) }));
      await dialog.getByRole("button", { name: "保存", exact: true }).click();
      await page.getByText("个性配置保存测试失败", { exact: true }).waitFor();
      await page.getByRole("tab", { name: "布局", exact: true }).click();
      assert.equal(await page.getByLabel("星体大小", { exact: true }).inputValue(), "25");
      await page.unroute("**/api/v1/management/projects/" + before.id);
      await dialog.getByRole("button", { name: "保存", exact: true }).click();
      await dialog.waitFor({ state: "hidden" });
      const saved = (await f.service.board()).projects[0]!;
      assert.equal(saved.planet!.size, 25); assert.equal(saved.planet!.color, "#336699"); assert.equal(saved.planet!.ring?.style, "double");
      assert.equal(saved.planet!.orbitRadius, .92); assert.ok(Math.abs(saved.planet!.ring!.tilt - Math.PI / 6) < .00001);
      await page.reload({ waitUntil: "networkidle" }); await open();
      assert.equal(await page.getByLabel("星体大小", { exact: true }).inputValue(), "25");
      const response = await page.request.patch(`${f.base}/api/v1/management/projects/${before.id}`, { data: { planet: { ...saved.planet, size: -1 }, expectedUpdatedAt: saved.updatedAt } });
      assert.equal(response.status(), 400);
      assert.deepEqual((await f.service.board()).projects[0]!.planet, saved.planet);
      assert.deepEqual(f.errors, []);
    } finally { await f.close(); }
  });

  it("edits project regression as free text, survives reload and clear, and keeps long drafts on failed saves", async () => {
    const f = await fixture();
    try {
      const { page } = f;
      page.setDefaultTimeout(20_000);
      const button = page.getByRole("button", { name: "配置 Neewer Home 通用回归范围", exact: true });
      await button.click();
      const content = page.getByLabel("回归内容", { exact: true });
      assert.equal(await content.inputValue(), "");
      await content.fill("登录回归\n\n任意段落，保留原文 <b>文本</b>");
      await page.getByRole("button", { name: "保存范围", exact: true }).click();
      await page.locator("#regression-scope-modal").waitFor({ state: "hidden" });
      await page.reload({ waitUntil: "networkidle" });
      await button.click();
      assert.equal(await content.inputValue(), "登录回归\n\n任意段落，保留原文 <b>文本</b>");
      await page.getByRole("button", { name: "取消", exact: true }).click();
      assert.equal(await button.evaluate(node => document.activeElement === node), true);
      await page.getByRole("button", { name: "配置 Neewer Studio 通用回归范围", exact: true }).click();
      assert.equal(await content.inputValue(), "");
      await page.getByRole("button", { name: "取消", exact: true }).click();
      await button.click();
      await page.route("**/projects/*/regression-scope", route => route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: "保存测试失败" }) }));
      const long = "长段落与回归范围\n\n".repeat(800);
      await content.fill(long);
      await page.getByRole("button", { name: "保存范围", exact: true }).click();
      await page.getByText("保存测试失败", { exact: true }).waitFor();
      assert.equal(await content.inputValue(), long);
      for (const width of [1440, 390]) {
        await resizeViewport(page, { width, height: 850 });
        const box = await page.locator("#regression-scope-modal").boundingBox();
        assert.ok(box && box.x >= 0 && box.x + box.width <= width && box.y >= 0 && box.y + box.height <= 850);
        assert.equal(await page.locator("#regression-scope-modal").evaluate(node => node.scrollWidth <= node.clientWidth), true);
        assert.equal(await page.getByRole("button", { name: "保存范围", exact: true }).isVisible(), true);
      }
      await page.unroute("**/projects/*/regression-scope");
      await content.fill("");
      await page.getByRole("button", { name: "保存范围", exact: true }).click();
      await page.locator("#regression-scope-modal").waitFor({ state: "hidden" });
      await page.reload({ waitUntil: "networkidle" }); await button.click();
      assert.equal(await content.inputValue(), "");
      assert.equal((await f.service.board()).projects.find(project => project.name === "Neewer Home")?.regressionScope, "");
      assert.deepEqual(f.errors, []);
    } finally { await f.close(); }
  });

  it("keeps action buttons aligned and inside project cards at narrow widths and with long names", async () => {
    const f = await fixture();
    try {
      await f.service.renameProject((await f.service.board()).projects[1]!.id, "Neewer Control Center 非常长的项目名称用于检查窄屏布局");
      await f.page.reload({ waitUntil: "networkidle" });
      for (const width of [1440, 1024, 768, 720, 560, 390, 320]) {
        await resizeViewport(f.page, { width, height: 900 });
        const cards = await f.page.locator(".target-group-head").evaluateAll(headers => headers.map(header => {
          const bounds = header.getBoundingClientRect();
          return [...header.querySelectorAll<HTMLElement>(".target-group-actions button")].map(button => {
            const box = button.getBoundingClientRect(), svg = button.querySelector("svg")?.getBoundingClientRect();
            return { x: box.x, y: box.y, right: box.right, height: box.height, left: bounds.left, end: bounds.right, overflow: button.scrollWidth > button.clientWidth + 1,
              iconOffset: button.classList.contains("target-group-add") && svg ? Math.abs(svg.x + svg.width / 2 - box.x - box.width / 2) + Math.abs(svg.y + svg.height / 2 - box.y - box.height / 2) : 0 };
          });
        }));
        for (const buttons of cards) for (const button of buttons) {
          assert.ok(button.x >= button.left && button.right <= button.end, `button clipped at ${width}`);
          assert.equal(button.overflow, false, `button content overflow at ${width}`);
          assert.equal(button.y, buttons[0]!.y, `button row alignment at ${width}`);
          assert.equal(button.height, 32, `button height at ${width}`); assert.ok(button.iconOffset <= 1);
        }
      }
      assert.deepEqual(f.errors, []);
    } finally { await f.close(); }
  });

  it("opens add-platform without expanding the background or moving it and keeps dropdowns out of layout", async () => {
    const f = await fixture();
    try {
      const { page } = f; page.setDefaultTimeout(20_000);
      const box = (selector: string) => page.locator(selector).first().boundingBox();
      for (const expanded of [true, false]) {
        if (!expanded) await page.locator("#settings-platform > summary").click();
        await page.locator("#platform-add").scrollIntoViewIfNeeded();
        const before = await box("#settings-compatibility"), scroll = await page.evaluate(() => scrollY);
        await page.locator("#platform-add").click();
        assert.deepEqual(await box("#settings-compatibility"), before);
        assert.equal(await page.locator("#settings-platform").evaluate((el: HTMLDetailsElement) => el.open), expanded);
        const modal = await box(".target-add-dialog"), footer = await box(".target-add-actions");
        await page.locator("#target-add-platform-select .custom-select-trigger").click();
        await page.getByRole("option", { name: "Windows", exact: true }).click();
        assert.deepEqual(await box(".target-add-dialog"), modal); assert.deepEqual(await box(".target-add-actions"), footer);
        await page.locator("#target-add-platform-select .custom-select-trigger").click();
        await page.keyboard.press("Escape");
        assert.equal(await page.locator("#target-add-modal").isVisible(), true);
        await page.keyboard.press("Escape");
        await page.locator("#target-add-modal").waitFor({ state: "hidden" });
        assert.deepEqual(await box("#settings-compatibility"), before); assert.equal(await page.evaluate(() => scrollY), scroll);
        assert.equal(await page.locator("#platform-add").evaluate(el => el === document.activeElement), true);
      }
      await page.locator("#settings-platform > summary").click();
      await page.locator('[data-group-add="Neewer Home"]').click();
      assert.equal(await page.locator("#target-add-project").isDisabled(), true);
      assert.equal(await page.locator(".target-add-dialog").evaluate(el => el.contains(document.activeElement)), true);
      await page.keyboard.press("Tab");
      assert.equal(await page.locator(".target-add-dialog").evaluate(el => el.contains(document.activeElement)), true);
      assert.deepEqual(f.errors, []);
    } finally { await f.close(); }
  });

  it("keeps regression editor and save actions stable, contains short-screen scrolling and protects unsaved text", async () => {
    const f = await fixture(); let releaseSave: (() => void) | undefined;
    try {
      const { page } = f; page.setDefaultTimeout(20_000);
      const trigger = page.getByRole("button", { name: "配置 Neewer Home 通用回归范围", exact: true });
      await trigger.scrollIntoViewIfNeeded();
      const before = await page.locator(".target-group").first().boundingBox();
      await trigger.click();
      assert.deepEqual(await page.locator(".target-group").first().boundingBox(), before);
      const editor = page.locator("#regression-scope-content"), save = page.getByRole("button", { name: "保存范围", exact: true });
      const draft = "任意回归内容，保持换行\n\n".repeat(600);
      const frame = await page.locator(".regression-scope-dialog").boundingBox(), footer = await page.locator(".regression-scope-actions").boundingBox();
      await editor.fill(draft);
      assert.deepEqual(await page.locator(".regression-scope-dialog").boundingBox(), frame);
      assert.deepEqual(await page.locator(".regression-scope-actions").boundingBox(), footer);
      let entered!: () => void;
      const started = new Promise<void>(resolve => { entered = resolve; }), gate = new Promise<void>(resolve => { releaseSave = resolve; });
      await page.route("**/projects/*/regression-scope", async route => { entered(); await gate; await route.fulfill({ status: 503, json: { error: "稍后重试保存" } }); });
      const saveBox = await save.boundingBox(); await save.click(); await started;
      assert.deepEqual(await page.getByRole("button", { name: "保存中…", exact: true }).boundingBox(), saveBox);
      await page.keyboard.press("Escape"); assert.equal(await page.locator("#regression-scope-modal").isVisible(), true);
      assert.ok(releaseSave); releaseSave(); await page.getByText("稍后重试保存", { exact: true }).waitFor();
      assert.equal(await editor.inputValue(), draft);
      for (const viewport of [{ width: 390, height: 850 }, { width: 768, height: 420 }, { width: 320, height: 480 }]) {
        await resizeViewport(page, viewport);
        const { bounds, actions, close } = await page.locator(".regression-scope-dialog").evaluate(el => ({
          bounds: el.getBoundingClientRect().toJSON(),
          actions: el.querySelector(".regression-scope-actions")!.getBoundingClientRect().toJSON(),
          close: el.querySelector(".target-add-close")!.getBoundingClientRect().toJSON(),
        }));
        assert.ok(actions.y >= bounds.y && actions.y + actions.height <= bounds.y + bounds.height && actions.y + actions.height <= viewport.height, JSON.stringify({ viewport, bounds, actions }));
        assert.ok(close.y >= bounds.y && close.y + close.height < bounds.y + bounds.height, JSON.stringify({ viewport, bounds, close }));
        assert.equal(await page.locator(".regression-scope-dialog").evaluate(el => el.scrollWidth <= el.clientWidth), true);
      }
      await resizeViewport(page, { width: 1440, height: 1000 });
      const editorBox = (await editor.boundingBox())!;
      await page.mouse.move(editorBox.x + 30, editorBox.y + 30); await page.mouse.down(); await page.mouse.move(2, 2); await page.mouse.up();
      assert.equal(await page.locator("#confirm").count(), 0, "dragging from the editor onto the backdrop must not dismiss it");
      await page.keyboard.press("Escape"); await page.locator("#confirm").waitFor();
      await page.locator("#confirm-cancel").click();
      assert.equal(await editor.inputValue(), draft);
      assert.equal(await page.locator(".regression-scope-dialog").evaluate(el => el.contains(document.activeElement)), true);
      await page.locator(".regression-scope-dialog .target-add-close").click();
      await page.locator("#confirm-accept").click(); await page.locator("#regression-scope-modal").waitFor({ state: "hidden" });
      assert.equal(await trigger.evaluate(el => el === document.activeElement), true);
      assert.deepEqual(await page.locator(".target-group").first().boundingBox(), before);
      assert.deepEqual(f.errors, []);
    } finally { releaseSave?.(); await f.close(); }
  });

  it("persists independent project and platform drags, rejects cross-project drops and preserves focused DOM", async () => {
    const f = await fixture();
    try {
      const { page, service } = f;
      await page.locator('[data-group-drag="Neewer Studio"]').dragTo(page.locator('[data-group-drag="Neewer Home"]'));
      await page.waitForFunction(() => document.querySelector("[data-group-drag]")?.getAttribute("data-group-drag") === "Neewer Studio");
      assert.equal((await service.board()).projects[0]?.name, "Neewer Studio");
      await page.locator('[data-target-drag="home-android"]').dragTo(page.locator('[data-target-drag="home-ios"]'));
      await page.waitForFunction(() => document.querySelector('[data-group-drag="Neewer Home"] [data-target-drag]')?.getAttribute("data-target-drag") === "home-android");
      const saved = (await service.board()).targets.map(item => item.id), count = f.writes.length;
      await page.locator('[data-target-drag="home-ios"]').dragTo(page.locator('[data-target-drag="studio-windows"]'));
      assert.equal(f.writes.length, count); assert.deepEqual((await service.board()).targets.map(item => item.id), saved);
      const grip = page.locator('[data-target-drag="home-ios"] .target-chip-grip');
      await grip.focus(); await grip.press("Alt+ArrowUp");
      await page.waitForFunction(() => document.querySelector('[data-group-drag="Neewer Home"] [data-target-drag]')?.getAttribute("data-target-drag") === "home-ios");
      assert.equal(await grip.evaluate(node => document.activeElement === node), true);
      await page.reload({ waitUntil: "networkidle" });
      assert.equal(await page.locator("[data-group-drag]").first().getAttribute("data-group-drag"), "Neewer Studio");
      assert.equal(await page.locator('[data-group-drag="Neewer Home"] [data-target-drag]').first().getAttribute("data-target-drag"), "home-ios");
      assert.deepEqual(f.errors, []);
    } finally { await f.close(); }
  });

  it("adds platforms to renamed projects, prevents duplicates and supports free project names and guarded deletion", async () => {
    const f = await fixture();
    try {
      const { page, service } = f, home = (await service.board()).projects.find(item => item.name === "Neewer Home")!;
      await page.locator(`[data-project-rename="${home.id}"]`).click();
      await page.getByLabel("输入项目名称").fill("Home <新名称>"); await page.getByLabel("输入项目名称").press("Enter");
      await page.locator('[data-group-add="Home <新名称>"]').click();
      assert.equal(await page.locator("#target-add-project").isDisabled(), true);
      await page.locator("#target-add-platform-select .custom-select-trigger").click();
      await page.getByRole("option", { name: "iOS", exact: true }).click();
      await page.locator("#target-add-submit").click();
      await page.getByText("该项目已包含此平台", { exact: true }).waitFor();
      assert.equal(await page.locator("#target-add-modal").isVisible(), true);
      await page.locator("#target-add-platform-select .custom-select-trigger").click();
      await page.getByRole("option", { name: "HarmonyOS", exact: true }).click();
      await page.locator("#target-add-submit").click(); await page.locator("#target-add-modal").waitFor({ state: "hidden" });
      assert.equal((await service.board()).projects.length, 2);
      assert.equal((await service.board()).targets.find(item => item.platform === "harmonyos")?.name, "Neewer Home");
      await page.locator("#settings-platform > summary").click();
      await page.locator("#platform-add").click(); await page.locator("#target-add-project").fill("自定义项目");
      await page.locator("#target-add-submit").click(); await page.locator("#target-add-modal").waitFor({ state: "hidden" });
      assert.equal(await page.locator("#settings-platform").evaluate((el: HTMLDetailsElement) => el.open), false);
      await page.locator("#settings-platform > summary").click(); await page.locator('[data-group-add="自定义项目"]').waitFor();
      const custom = (await service.board()).projects.find(item => item.name === "自定义项目")!;
      await page.locator(`[data-project-delete="${custom.id}"]`).click(); await page.locator("#confirm-cancel").click();
      assert.equal((await service.board()).projects.length, 3);
      await page.locator(`[data-project-delete="${custom.id}"]`).click(); await page.locator("#confirm-accept").click();
      await page.locator('[data-group-drag="自定义项目"]').waitFor({ state: "detached" });
      await service.createCandidate({ projectId: home.id, title: "项目删除保护", owner: "主责", linkedTargets: home.targets });
      await page.locator(`[data-project-delete="${home.id}"]`).click(); await page.locator("#confirm-accept").click();
      await page.locator("#notice").filter({ hasText: /任务/ }).waitFor();
      assert.ok((await service.board()).projects.some(item => item.id === home.id));
      assert.deepEqual(f.errors, []);
    } finally { await f.close(); }
  });

  it("keeps failed drafts, serializes writes and does not resubmit a confirmed save after refresh failure", async () => {
    const f = await fixture();
    try {
      const { page, service } = f;
      let failWrite = true, failRead = false, writes = 0;
      await page.route("**/api/v1/management/targets", async route => {
        if (route.request().method() !== "PATCH") return route.continue();
        writes++;
        if (failWrite) return route.fulfill({ status: 503, json: { error: "暂时无法保存" } });
        const response = await route.fetch(); failRead = true; await route.fulfill({ response });
      });
      await page.route("**/api/v1/management/board", route => failRead ? route.fulfill({ status: 503, json: { error: "暂时无法刷新" } }) : route.continue());
      await page.locator("#platform-add").click(); await page.locator("#target-add-project").fill("待保存的项目");
      await page.locator("#target-add-platform-select .custom-select-trigger").click();
      await page.getByRole("option", { name: "iOS", exact: true }).click();
      await page.locator("#target-add-submit").click(); await page.getByText("暂时无法保存", { exact: true }).waitFor();
      assert.equal(await page.locator("#target-add-project").inputValue(), "待保存的项目");
      failWrite = false;
      await page.locator("#target-add-submit").evaluate((button: HTMLButtonElement) => { button.click(); button.click(); });
      await page.locator("#target-add-modal").waitFor({ state: "hidden" });
      assert.equal(writes, 2); assert.equal((await service.board()).projects.filter(item => item.name === "待保存的项目").length, 1);
      await page.locator("#notice").filter({ hasText: /已新增.*刷新失败/ }).waitFor();
      failRead = false; await page.unroute("**/api/v1/management/targets");
      await page.locator("#refresh").click(); await page.locator('[data-group-add="待保存的项目"]').waitFor();
      assert.deepEqual(f.errors, []);
    } finally { await f.close(); }
  });

  it("validates and crops logos, restores the original and never saves cancellation on narrow screens", async () => {
    const f = await fixture(390);
    try {
      const { page, service } = f, home = (await service.board()).projects.find(item => item.name === "Neewer Home")!;
      await page.locator('[data-group-logo="Neewer Home"]').click();
      await page.locator("#target-add-logo").setInputFiles({ name: "not-image.txt", mimeType: "text/plain", buffer: Buffer.from("invalid") });
      await page.locator("#notice").filter({ hasText: /512 KB/ }).waitFor();
      const png = await page.evaluate(() => { const c = document.createElement("canvas"); c.width = 400; c.height = 180; const x = c.getContext("2d")!; x.fillStyle = "#208c99"; x.fillRect(0, 0, 400, 180); return c.toDataURL(); });
      await page.locator("#target-add-logo").setInputFiles({ name: "logo.png", mimeType: "image/png", buffer: Buffer.from(png.split(",")[1]!, "base64") });
      const crop = page.locator("#target-add-logo-crop"); await crop.waitFor();
      await crop.focus(); await crop.press("ArrowRight"); await crop.press("Shift+ArrowDown");
      const frame = await page.locator(".target-logo-editor-dialog").boundingBox();
      assert.ok(frame && frame.x >= 0 && frame.x + frame.width <= 390 && frame.y + frame.height <= 1000);
      await page.getByRole("button", { name: "保存", exact: true }).click(); await page.locator("#target-logo-editor-modal").waitFor({ state: "hidden" });
      const saved = (await service.board()).projects.find(item => item.id === home.id)!.logoDataUrl;
      assert.match(saved, /^data:image\/jpeg;base64,/);
      await page.locator('[data-group-logo="Neewer Home"]').click();
      await page.locator("#target-add-logo-clear").click(); await page.locator("#target-add-logo-restore").click();
      await page.getByRole("button", { name: "保存", exact: true }).click(); await page.locator("#target-logo-editor-modal").waitFor({ state: "hidden" });
      assert.equal((await service.board()).projects.find(item => item.id === home.id)!.logoDataUrl, saved);
      await page.locator('[data-group-logo="Neewer Home"]').click(); await page.locator("#target-add-logo-clear").click(); await page.getByRole("button", { name: "取消", exact: true }).click();
      assert.equal((await service.board()).projects.find(item => item.id === home.id)!.logoDataUrl, saved);
      await page.locator('[data-group-logo="Neewer Home"]').click(); await page.locator("#target-add-logo-clear").click(); await page.getByRole("button", { name: "保存", exact: true }).click(); await page.locator("#target-logo-editor-modal").waitFor({ state: "hidden" });
      assert.equal((await service.board()).projects.find(item => item.id === home.id)!.logoDataUrl, PROJECT_LOGO_CONFIG.generic);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth), false);
      assert.deepEqual(f.errors, []);
    } finally { await f.close(); }
  });
});
