import { createTestReportsModule } from "../../src/test-reports/module.js";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { listenForBrowser } from "../helpers/browser-server.js";
import { after, before, describe, it } from "node:test";
import { chromium, type Browser } from "playwright-core";
import { createRelayApplication } from "../../src/application.js";
import { createRelayServer } from "../helpers/authenticated-server.js";
import { createManagementUiModule } from "../../src/management-ui/module.js";
import { createReleaseTestingModule } from "../../src/release-testing/module.js";
import { InMemoryReleaseTestingRepository } from "../../src/release-testing/repository.js";
import { ReleaseTestingService } from "../../src/release-testing/service.js";
import { qaAppConfig } from "../helpers/qa-snapshot-fixture.js";
import { THEMES } from "../../src/management-ui/themes.js";
import { createAssignmentNotificationModule } from "../../src/release-testing/assignment-module.js";
import { InMemoryNotificationTaskRepository } from "../../src/notifications/repository.js";

const executablePath = [chromium.executablePath(), "C:/Program Files/Google/Chrome/Application/chrome.exe", "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "/usr/bin/chromium", "/usr/bin/google-chrome"].find(existsSync);

describe("integrated management platform", { skip: !executablePath }, () => {
  let browser: Browser;
  before(async () => { browser = await chromium.launch({ headless: true, executablePath }); });
  after(async () => { await browser?.close(); });

  async function fixture(empty = false) {
    const repository = new InMemoryReleaseTestingRepository();
    const service = new ReleaseTestingService(repository);
    if (!empty) {
      await repository.savePersonnel([
        { id: "tester-1", name: "林悦", role: "tester", userId: "u1", enabled: true, createdAt: "2026-11-21", updatedAt: "2026-11-21" },
        { id: "tester-2", name: "陈晨", role: "tester", userId: "u2", enabled: true, createdAt: "2026-11-21", updatedAt: "2026-11-21" },
        { id: "developer-1", name: "王浩", role: "developer", userId: "u3", enabled: true, createdAt: "2026-11-21", updatedAt: "2026-11-21" },
      ]);
      await service.saveTargets([
        { id: "home-ios", name: "Neewer Home", platform: "ios", kind: "app", enabled: true },
        { id: "home-android", name: "Neewer Home", platform: "android", kind: "app", enabled: true },
        { id: "studio-windows", name: "Neewer Studio", platform: "windows", kind: "pc", enabled: true },
      ]);
      const home = (await service.board()).projects.find(project => project.name === "Neewer Home")!;
      for (const title of ["连接稳定性回归", "登录与房间设置回归", "灯带场景控制验证"]) await service.createCandidate({ projectId: home.id, title, owner: "测试主责", linkedTargets: home.targets });
    }
    const app = createRelayApplication([createManagementUiModule(), createReleaseTestingModule(repository), createAssignmentNotificationModule(repository, new InMemoryNotificationTaskRepository(), { enabled: false }), createTestReportsModule({ releaseRepository: repository })]);
    const server = createRelayServer(qaAppConfig, app);
    const base = await listenForBrowser(server);
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, locale: "zh-CN", reducedMotion: "reduce" });
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    page.setDefaultNavigationTimeout(30000);
    const errors: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
    return { page, base, context, service, repository, errors, async close() { await context.close(); server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); await app.dispose(); } };
  }

  it("keeps glass navigation aligned through motion, keyboard, collapse, themes and mobile wrapping", async () => {
    const f = await fixture();
    try {
      const { page, base } = f;
      await mkdir(".artifacts/navigation-glass", { recursive: true });
      await page.emulateMedia({ reducedMotion: "no-preference" });
      await page.goto(base + "/management#home", { waitUntil: "networkidle" });
      const aligned = (href?: string) => page.waitForFunction(expected => {
        const nav = document.querySelector(".platform-sidebar nav")!;
        const link = nav.querySelector('[aria-current="page"]');
        const active = link?.getBoundingClientRect();
        const lens = nav.querySelector(".platform-nav-lens")!.getBoundingClientRect();
        return (!expected || link?.getAttribute("href") === expected) && active
          && [active.x - lens.x, active.y - lens.y, active.width - lens.width, active.height - lens.height].every(value => Math.abs(value) < .5)
          && !document.querySelector(".platform-shell")!.getAnimations().some(animation => animation.playState === "running")
          && !nav.getAnimations({ subtree: true }).some(animation => animation.playState === "running");
      }, href);
      await aligned();
      const shell = await page.locator(".platform-sidebar").boundingBox();
      await page.locator('.platform-sidebar a[href="#tasks"]').focus();
      await page.keyboard.press("Enter");
      await page.waitForFunction(() => document.querySelector(".platform-shell")?.getAttribute("data-view") === "tasks");
      await aligned();
      assert.deepEqual(await page.locator(".platform-sidebar").boundingBox(), shell, "changing pages must not shift the glass shell");
      await page.locator("[data-task-open]").first().waitFor();
      await page.locator("#platform-content").focus();
      await page.screenshot({ path: ".artifacts/navigation-glass/tasks.png" });
      await page.evaluate(() => { location.hash = "settings"; });
      await page.waitForFunction(() => document.querySelector('.platform-sidebar a[aria-current="page"]')?.getAttribute("href") === "#settings");
      await page.evaluate(() => { location.hash = "home"; });
      await aligned("#home");
      assert.equal(await page.locator('.platform-sidebar a[aria-current="page"]').getAttribute("href"), "#home", "an interrupted animation lands on the latest selection");
      const navGeometry = await page.locator(".platform-sidebar nav").boundingBox();
      await page.mouse.move(80, 310);
      await page.mouse.move(150, 340, { steps: 10 });
      await page.waitForFunction(() => !!(document.querySelector(".platform-sidebar-sheen") as HTMLElement)?.style.transform);
      assert.deepEqual(await page.locator(".platform-sidebar nav").boundingBox(), navGeometry, "pointer lighting does not move navigation");
      await page.mouse.move(700, 100);
      await page.waitForFunction(() => !document.querySelector(".platform-sidebar")?.hasAttribute("data-glass-hover"));
      for (const theme of THEMES) {
        await page.locator(".platform-theme > button").click();
        await page.locator(".platform-theme-grid").getByRole("button", { name: theme.name, exact: true }).click();
        await aligned();
        assert.deepEqual(await page.locator(".platform-sidebar").boundingBox(), shell, "theme switches preserve geometry");
        await page.screenshot({ path: `.artifacts/navigation-glass/${theme.id}.png` });
        await page.locator(".platform-sidebar").screenshot({ path: `.artifacts/navigation-glass/${theme.id}-sidebar.png` });
      }
      await page.getByRole("button", { name: "折叠侧边栏" }).click();
      await aligned();
      await page.screenshot({ path: ".artifacts/navigation-glass/collapsed.png" });
      const collapsedWidth = (await page.locator(".platform-sidebar").boundingBox())!.width;
      assert.ok(collapsedWidth < 80 && collapsedWidth > 44);
      await page.getByRole("button", { name: "展开侧边栏" }).click();
      await aligned();
      await page.setViewportSize({ width: 1024, height: 540 });
      await page.locator('.platform-sidebar a[href="#settings"]').focus();
      await page.keyboard.press("Enter");
      await page.waitForFunction(() => document.querySelector(".platform-shell")?.getAttribute("data-view") === "settings");
      await aligned();
      const footer = (await page.locator(".platform-sidebar-foot").boundingBox())!;
      assert.ok(footer.y + footer.height <= 540, "navigation scrolls within a short viewport without pushing out its footer");
      await page.setViewportSize({ width: 390, height: 844 });
      await aligned();
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      await page.screenshot({ path: ".artifacts/navigation-glass/mobile.png" });
      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.locator('.platform-sidebar nav a[href="#home"]').click();
      await aligned("#home");
      assert.equal(await page.locator(".platform-sidebar-sheen").isVisible(), false);
      await page.emulateMedia({ forcedColors: "active" });
      await page.waitForFunction(() => getComputedStyle(document.querySelector('.platform-sidebar a[aria-current="page"]')!).outlineStyle === "solid");
      assert.deepEqual(f.errors, []);
    } finally { await f.close(); }
  });

  it("anchors sidebar icons during interrupted collapse and restores pointer lighting after resizing", async () => {
    const f = await fixture();
    try {
      const { page, base } = f;
      await page.emulateMedia({ reducedMotion: "no-preference" });
      await page.goto(base + "/management#home", { waitUntil: "networkidle" });
      for (const interrupt of [true, false]) {
        const frames = await page.evaluate(async interrupted => {
          const samples: number[][] = [];
          const selectors = [".platform-brand > img", ".platform-sidebar nav a > svg", ".platform-connection-dot"];
          for (let index = 0; index < 18; index++) {
            samples.push(selectors.map(selector => {
              const rect = document.querySelector(selector)!.getBoundingClientRect();
              return rect.x + rect.width / 2;
            }));
            if (index === 0 || (interrupted && [3, 7].includes(index))) (document.querySelector(".platform-sidebar-toggle") as HTMLButtonElement).click();
            await new Promise(requestAnimationFrame);
          }
          return samples;
        }, interrupt);
        for (let icon = 0; icon < 3; icon++) {
          const positions = frames.map(frame => frame[icon]!);
          assert.ok(Math.max(...positions) - Math.min(...positions) < .5, `icon ${icon} moved sideways while ${interrupt ? "interrupting" : "expanding"} the sidebar`);
        }
      }
      assert.equal(await page.getByRole("button", { name: "折叠侧边栏" }).count(), 1);
      await page.mouse.move(110, 330);
      await page.waitForFunction(() => document.querySelector(".platform-sidebar")?.hasAttribute("data-glass-hover"));
      await page.setViewportSize({ width: 1400, height: 540 });
      await page.mouse.move(120, 340);
      await page.waitForFunction(() => document.querySelector(".platform-sidebar")?.hasAttribute("data-glass-hover"));
      const transform = await page.locator(".platform-sidebar-sheen").evaluate(node => getComputedStyle(node).transform);
      await page.mouse.move(150, 350);
      await page.waitForFunction(previous => getComputedStyle(document.querySelector(".platform-sidebar-sheen")!).transform !== previous, transform);
      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.waitForFunction(() => !document.querySelector(".platform-sidebar")?.hasAttribute("data-glass-hover"));
      await page.mouse.move(140, 340);
      assert.equal(await page.locator(".platform-sidebar").getAttribute("data-glass-hover"), null);
      await page.emulateMedia({ reducedMotion: "no-preference" });
      await page.waitForFunction(() => !matchMedia("(prefers-reduced-motion: reduce)").matches);
      await page.mouse.move(150, 350);
      await page.waitForFunction(() => document.querySelector(".platform-sidebar")?.hasAttribute("data-glass-hover"));
      for (const width of [721, 720, 390, 320]) {
        await page.setViewportSize({ width, height: 844 });
        await page.locator('.platform-sidebar nav a[href="#settings"]').focus();
        await page.keyboard.press("Enter");
        await page.waitForFunction(() => document.querySelector(".platform-shell")?.getAttribute("data-view") === "settings");
        await page.locator("#settings-platform").waitFor({ state: "visible" });
        await page.mouse.move(width - 20, 400);
        await page.waitForFunction(() => !document.querySelector(".platform-sidebar nav")!.getAnimations({ subtree: true }).some(animation => animation.playState === "running"));
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `sidebar at ${width}px overflows`);
        await page.screenshot({ path: `.artifacts/navigation-glass/boundary-${width}.png` });
        await page.locator(".platform-theme > button").click();
        const picker = page.locator(".platform-theme-panel");
        assert.equal(await picker.evaluate(node => {
          const rect = node.getBoundingClientRect();
          return rect.x >= 0 && rect.right <= innerWidth && node.contains(document.elementFromPoint(rect.x + 12, rect.y + 12));
        }), true, `theme picker stays visible above the glass at ${width}px`);
        await page.locator(".platform-theme-grid button").first().click();
        await page.locator(".platform-account-trigger").click();
        const menu = page.getByRole("menu", { name: "账号操作" });
        assert.equal(await menu.evaluate(node => {
          const rect = node.getBoundingClientRect();
          return rect.x >= 0 && rect.right <= innerWidth && node.contains(document.elementFromPoint(rect.x + 12, rect.y + 12));
        }), true, `account menu stays above the glass at ${width}px`);
        await page.keyboard.press("Escape");
        assert.equal(await page.locator(".platform-account-trigger").evaluate(node => node === document.activeElement), true);
      }
      assert.deepEqual(f.errors, []);
    } finally { await f.close(); }
  });

  it("keeps one shell and mounted workbench across navigation, history, aliases and reload", async () => {
    const f = await fixture();
    try {
      const { page, base } = f;
      await page.goto(base + "/management", { waitUntil: "networkidle" });
      assert.equal(await page.locator("#home-title").isVisible(), true);
      assert.equal(await page.locator(".platform-workbench").count(), 0);
      assert.equal(await page.locator(".platform-module-card.module-settings").count(), 0);
      assert.equal(await page.locator('.platform-home-note a[href="#settings"]').count(), 1);
      const toggle = page.getByRole("button", { name: "折叠侧边栏" });
      assert.equal(await toggle.getAttribute("aria-expanded"), "true", "navigation starts expanded");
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
      await toggle.click();
      await page.locator('.platform-sidebar a[href="#settings"]').click();
      await page.locator('.platform-sidebar a[href="#tasks"]').click();
      assert.equal(await page.getByRole("button", { name: "展开侧边栏" }).count(), 1, "navigation preserves a manual collapse");
      await page.reload({ waitUntil: "networkidle" });
      assert.equal(await page.getByRole("button", { name: "折叠侧边栏" }).count(), 1, "reloading tasks restores expanded navigation");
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
      const source = page.locator(`[data-task-id="${original[2]}"]`);
      const destination = page.locator(`[data-task-id="${original[0]}"]`);
      assert.equal(await source.evaluate((node: HTMLElement) => node.draggable), false);
      assert.equal(await source.locator('[draggable="true"]').count(), 1);
      assert.equal(await source.evaluate(node => getComputedStyle(node).cursor), "default");
      assert.equal(await source.locator(".task-sort-handle").evaluate(node => getComputedStyle(node).cursor), "grab");
      assert.equal(await page.locator('.project-switcher-trigger .project-switcher-all-mark').count(), 1);
      assert.equal(await source.locator(".task-sort-handle .project-logo").getAttribute("draggable"), "false");
      await source.locator(".task-card-meta").dragTo(destination.locator(".task-card-meta"));
      assert.deepEqual((await service.board()).candidates.map(task => task.id), original, "dragging card content must not reorder tasks");
      await source.locator(".task-sort-handle").dragTo(destination);
      await page.waitForFunction(id => document.querySelector("[data-task-id]")?.getAttribute("data-task-id") === id, original[2]);
      const sorted = (await service.board()).candidates.map(task => task.id);
      assert.deepEqual(sorted, [original[2], original[0], original[1]]);
      assert.equal(await page.locator(".task-sort-menu:popover-open").count(), 0);
      assert.equal(await page.locator("#evidence-modal").count(), 0);
      const progress = (await service.board()).candidates.map(task => [task.id, task.currentProgress]);
      await page.locator("[data-platform-focus]").first().click();
      await page.locator("#evidence-modal").waitFor({ state: "visible" });
      assert.deepEqual((await service.board()).candidates.map(task => [task.id, task.currentProgress]), progress);
      await page.locator("#close-evidence").click();
      assert.deepEqual(await page.locator("[data-task-id]").evaluateAll(nodes => nodes.map(node => node.getAttribute("data-task-id"))), sorted);
      await page.locator(".project-switcher-trigger").click();
      await page.locator('[data-project-drag="Neewer Studio"]').dragTo(page.locator('[data-project-drag="Neewer Home"]'));
      await page.waitForFunction(() => document.querySelector("[data-project-drag]")?.getAttribute("data-project-drag") === "Neewer Studio");
      assert.equal((await service.board()).projects[0]?.name, "Neewer Studio");
      await page.reload({ waitUntil: "networkidle" });
      assert.equal(await page.locator("[data-project-drag]").first().getAttribute("data-project-drag"), "Neewer Studio");
      await page.locator(".project-switcher-trigger").click();
      await page.locator('[data-project-drag="Neewer Home"]').click();
      assert.deepEqual(await page.locator("[data-task-id]").evaluateAll(nodes => nodes.map(node => node.getAttribute("data-task-id"))), sorted);
      assert.deepEqual(f.errors, []);
    } finally { await f.close(); }
  });

  it("configures project businesses, keeps additions scoped and preserves filtered sorting and layout", async () => {
    const f = await fixture();
    try {
      const { page, base, service, repository } = f;
      const board = await service.board();
      const home = board.projects.find(project => project.name === "Neewer Home")!;
      const studio = board.projects.find(project => project.name === "Neewer Studio")!;
      const web = await service.createProject({ name: "Web 项目", owner: "owner", business: "web" });
      await service.reorderProjects([home.id, web.id, studio.id]);
      await page.goto(base + "/management#settings", { waitUntil: "networkidle" });
      await page.locator("#settings-platform > summary").click();
      const filter = page.getByRole("group", { name: "按业务筛选项目" });
      const chooseBusiness = async (projectId: string, value: string) => {
        await page.locator(`#project-business-${projectId}-select .custom-select-trigger`).click();
        await page.locator(`#project-business-${projectId}-options [data-value="${value}"]`).click();
        await page.waitForFunction(({ projectId, value }) => (document.getElementById(`project-business-${projectId}`) as HTMLInputElement)?.value === value, { projectId, value });
      };
      assert.equal(await filter.getByRole("button").count(), 4);
      assert.deepEqual(await filter.getByRole("button").allTextContents(), ["全部3", "App2", "Web1", "效能平台0"]);
      await filter.getByRole("button", { name: "App 2", exact: true }).click();
      assert.equal(await page.locator(".target-group").count(), 2);
      await page.getByRole("button", { name: "调整 Neewer Studio 顺序", exact: true }).focus();
      await page.keyboard.press("Alt+ArrowUp");
      await page.waitForFunction(() => document.querySelector(".target-group")?.getAttribute("data-group-drag") === "Neewer Studio");
      assert.deepEqual((await repository.listProjects()).map(project => project.id), [studio.id, web.id, home.id]);
      await page.getByRole("button", { name: "调整 Neewer Home 顺序", exact: true }).dragTo(page.locator('[data-group-drag="Neewer Studio"]'));
      await page.waitForFunction(() => document.querySelector(".target-group")?.getAttribute("data-group-drag") === "Neewer Home");
      assert.deepEqual((await repository.listProjects()).map(project => project.id), [home.id, web.id, studio.id]);
      await filter.getByRole("button", { name: "全部 3", exact: true }).click();
      let fail = true;
      await page.route(`**/api/v1/management/projects/${home.id}`, async route => {
        if (fail && route.request().method() === "PATCH") await route.fulfill({ status: 503, json: { error: "保存失败" } });
        else await route.fallback();
      });
      await page.locator(`#project-business-${home.id}-select .custom-select-trigger`).click();
      await page.locator(`#project-business-${home.id}-options [data-value="web"]`).click();
      await page.locator(".notice").filter({ hasText: "保存失败" }).waitFor();
      assert.equal(await page.locator(`#project-business-${home.id}`).inputValue(), "app");
      fail = false;
      await chooseBusiness(home.id, "web");
      assert.equal((await repository.listProjects()).find(project => project.id === home.id)?.business, "web");
      await page.locator('[data-group-add="Neewer Home"]').click();
      assert.equal(await page.locator("#target-add-business").inputValue(), "web");
      assert.equal(await page.locator("#target-add-business-select .custom-select-trigger").isDisabled(), true);
      assert.equal(await page.locator("#target-add-business-select .custom-select-trigger").evaluate(node => getComputedStyle(node).cursor), "default");
      await page.locator("#target-add-platform-select .custom-select-trigger").click();
      await page.locator('#target-add-platform-options [data-value="macos"]').click();
      await page.locator("#target-add-submit").click();
      await page.locator("#target-add-modal").waitFor({ state: "hidden" });
      assert.equal((await repository.listProjects()).find(project => project.id === home.id)?.business, "web");
      await filter.getByRole("button", { name: "效能平台 0", exact: true }).click();
      await page.getByText("此业务暂无项目", { exact: true }).waitFor();
      await page.locator("#platform-add").click();
      assert.equal(await page.locator("#target-add-business").inputValue(), "productivity");
      await page.locator("#target-add-project").fill("效能服务");
      await page.locator("#target-add-platform-select .custom-select-trigger").click();
      await page.locator('#target-add-platform-options [data-value="server"]').click();
      await page.locator("#target-add-submit").click();
      await page.locator("#target-add-modal").waitFor({ state: "hidden" });
      const productivity = (await repository.listProjects()).find(project => project.name === "效能服务")!;
      assert.equal(productivity.business, "productivity");
      assert.equal(productivity.targets.length, 1);
      await page.reload({ waitUntil: "networkidle" });
      assert.equal(await page.locator(`#project-business-${productivity.id}`).inputValue(), "productivity");
      await mkdir(".artifacts/project-business", { recursive: true });
      for (const width of [1440, 768, 390, 320]) {
        await page.setViewportSize({ width, height: 1000 });
        await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
        const header = page.locator('[data-group-drag="Neewer Home"] .target-group-head');
        assert.equal(await header.evaluate(element => element.scrollWidth <= element.clientWidth), true, `header fits at ${width}`);
        await header.scrollIntoViewIfNeeded();
        const before = await header.boundingBox();
        await page.locator(`#project-business-${home.id}-select .custom-select-trigger`).click();
        const menu = page.locator(`#project-business-${home.id}-select .select-popover`);
        const bounds = await menu.boundingBox();
        assert.ok(bounds && bounds.x >= 0 && bounds.x + bounds.width <= width);
        assert.deepEqual(await header.boundingBox(), before);
        await page.keyboard.press("Escape");
        await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
        await page.screenshot({ path: `.artifacts/project-business/settings-${width}.png`, fullPage: true });
      }
      assert.deepEqual(f.errors.filter(error => !error.includes("503")), []);
    } finally { await f.close(); }
  });

  it("creates a project with its first platform and adds another without duplicating the project", async () => {
    const f = await fixture(true);
    try {
      const { page, base, repository, service } = f;
      await repository.savePersonnel([{ id: "tester-1", name: "林悦", userId: "u1", enabled: true, createdAt: "2026-11-30", updatedAt: "2026-11-30" }]);
      await page.goto(base + "/management#settings", { waitUntil: "networkidle" });
      await page.locator("#platform-add").click();
      await page.locator("#target-add-project").fill("自动化工具");
      await page.locator("#target-add-business-select .custom-select-trigger").click();
      await page.locator('#target-add-business-options [data-value="productivity"]').click();
      assert.equal(await page.locator("#target-add-submit").isDisabled(), true, "platform is required for a new project");
      await page.locator("#target-add-platform-select .custom-select-trigger").click();
      await page.locator('#target-add-platform-options [data-value="ios"]').click();
      await page.locator("#target-add-submit").click();
      await page.locator("#target-add-modal").waitFor({ state: "hidden" });
      const project = (await repository.listProjects())[0]!;
      assert.equal(project.name, "自动化工具"); assert.equal(project.business, "productivity");
      assert.equal(project.targets.length, 1); assert.equal((await repository.listTargets())[0]!.platform, "ios");
      await page.reload({ waitUntil: "networkidle" });
      await page.locator('.platform-sidebar a[href="#tasks"]').click();
      await page.locator("#new-candidate").click();
      assert.equal(await page.locator("#project-id").inputValue(), "");
      await page.locator("#project-id-select .custom-select-trigger").click();
      await page.locator(`#project-id-select [data-value="${project.id}"]`).click();
      assert.equal(await page.locator("#candidate-apps input").count(), 1);
      await page.locator("#candidate-title").fill("绑定平台的任务");
      await page.locator("#candidate-owner-select .custom-select-trigger").click();
      await page.locator('#candidate-owner-options [data-person-id="tester-1"]').click();
      await page.locator('#candidate-form button[type="submit"]').click();
      await page.locator("#modal").waitFor({ state: "hidden" });
      const task = (await repository.listCandidates())[0]!;
      assert.deepEqual(task.linkedTargets, project.targets); assert.equal(task.currentProgress, "development-ready");
      await page.locator(`[data-task-open="${task.id}"]`).click();
      assert.equal(await page.locator("#detail-route").count(), 1);
      await page.locator("#close-evidence").click();
      await page.locator('.platform-sidebar a[href="#settings"]').click();
      await page.locator("#settings-platform > summary").click();
      await page.locator('[data-group-add="自动化工具"]').click();
      assert.equal(await page.locator("#target-add-submit").isDisabled(), true, "empty existing project is not duplicated by an unchanged submission");
      const business = page.locator("#target-add-business-select .custom-select-trigger");
      assert.equal(await business.isDisabled(), true);
      assert.equal(await business.evaluate(node => getComputedStyle(node).cursor), "default");
      await page.locator("#target-add-platform-select .custom-select-trigger").click();
      await page.locator('#target-add-platform-options [data-value="windows"]').click();
      await page.locator("#target-add-submit").click();
      await page.locator("#target-add-modal").waitFor({ state: "hidden" });
      const board = await service.board();
      assert.equal(board.projects.length, 1); assert.equal(board.projects[0]!.id, project.id);
      assert.equal(board.projects[0]!.business, "productivity");
      assert.equal(board.projects[0]!.targets.length, 2);
      assert.deepEqual(board.targets.map(target => target.platform).sort(), ["ios", "windows"]);
      assert.deepEqual(board.candidates[0]!.linkedTargets, project.targets, "adding project scope does not silently change existing tasks");
      assert.deepEqual(f.errors, []);
    } finally { await f.close(); }
  });

  it("filters task cards by platform and keeps the selected platform progress isolated", async () => {
    const f = await fixture();
    try {
      const { page, base, service } = f;
      const home = (await service.board()).projects.find(project => project.name === "Neewer Home")!;
      await service.createCandidate({ projectId: home.id, title: "iOS 专属窗口", owner: "主责", linkedTargets: ["home-ios"] });
      await service.createCandidate({ projectId: home.id, title: "Android 专属窗口", owner: "主责", linkedTargets: ["home-android"] });
      await page.goto(base + "/management#tasks", { waitUntil: "networkidle" });
      await page.getByRole("button", { name: "展开平台筛选", exact: true }).click();
      await page.locator('[data-platform-filter="ios"]').click();
      await page.screenshot({ path: ".artifacts/task-board-ios-filter.png", fullPage: true });
      assert.equal(await page.locator(".task-card").count(), 4);
      assert.equal(await page.locator('.task-card [data-platform-focus="home-ios"]').count(), 4);
      assert.equal(await page.locator('.task-card [data-platform-focus="home-android"]').count(), 0);
      assert.equal(await page.locator('[data-platform-filter="ios"]').getAttribute("aria-pressed"), "true");
      await page.locator("[data-task-open]").first().click();
      await page.locator("#evidence-modal").waitFor({ state: "visible" });
      assert.equal(await page.locator('[data-detail-platform][aria-pressed=true]').getAttribute("data-detail-platform"), await page.locator('[data-detail-platform]').first().getAttribute("data-detail-platform"));
      assert.match(await page.locator(".detail-context").innerText(), /^Neewer Home · .+$/);
      assert.match(await page.locator("#task-priority").inputValue(), /^P[0-3]$/);
      assert.equal(await page.locator("#advance-stage").count(), 1);
      await page.locator("#close-evidence").click();
      await page.locator('.task-card [data-platform-focus="home-ios"]').first().click();
      assert.equal(await page.locator('[data-detail-platform][aria-pressed=true]').getAttribute("data-detail-platform"), "home-ios");
      assert.equal(await page.locator('[data-detail-platform-context="home-ios"]').count(), 1);
      assert.match(await page.locator('#advance-stage').getAttribute("aria-label") ?? "", /iOS/);
      await page.screenshot({ path: ".artifacts/task-detail-ios-scope.png", fullPage: true });
      await page.locator("#close-evidence").click();
      await page.locator('[data-platform-filter="all"]').click();
      await page.waitForFunction(() => document.querySelectorAll(".task-card").length === 5);
      assert.equal(await page.locator(".task-card").count(), 5);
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
      await page.locator(".platform-theme-grid").getByRole("button", { name: "暖纸青松", exact: true }).click();
      const paper = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--paper"));
      assert.equal(paper.trim(), "#f3f1eb");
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
      assert.equal(await page.locator(".platform-theme > button").textContent(), "暖纸青松");
      assert.deepEqual(f.errors, []);
    } finally { await f.close(); }
  });

  it("switches four palettes without moving the shell, cards, settings or dialogs", async () => {
    const f = await fixture();
    try {
      const { page, base } = f;
      const geometry = (selector: string) => page.locator(selector).evaluateAll(nodes => nodes.filter(node => node.getBoundingClientRect().width > 0).map(node => {
        const r = node.getBoundingClientRect(), s = getComputedStyle(node);
        return { rect: [r.x, r.y, r.width, r.height], font: [s.fontFamily, s.fontSize, s.lineHeight, s.fontWeight] };
      }));
      for (const width of [1440, 390]) {
        await page.setViewportSize({ width, height: 1000 });
        for (const view of ["home", "tasks", "settings"]) {
          await page.goto(base + `/management#${view}`, { waitUntil: "networkidle" });
          if (view === "tasks") await page.locator("[data-task-open]").first().waitFor();
          if (view === "home") await page.locator(".platform-module-card").first().waitFor();
          if (view === "settings") await page.locator("#settings-platform > summary").click();
          const selectors = ".platform-sidebar, .platform-main, .platform-topbar, .platform-toolbar, .platform-theme > button, .platform-module-card, .task-header-content, .workspace-head, .task-card, .settings-section, .target-group";
          const baseline = await geometry(selectors);
          let detail: unknown, creation: unknown;
          for (const theme of THEMES) {
            await page.evaluate(() => window.scrollTo(0, 0));
            await page.locator(".platform-theme > button").click();
            assert.equal(await page.locator(".platform-theme-grid button").count(), 4);
            await page.locator(".platform-theme-grid").getByRole("button", { name: theme.name, exact: true }).click();
            await page.waitForFunction(id => document.documentElement.dataset.theme === id, theme.id);
            assert.deepEqual(await geometry(selectors), baseline, `${view}/${width}/${theme.id} moved`);
            assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).colorScheme), theme.mode);
            assert.equal(await page.locator(".platform-theme > button").textContent(), theme.name);
            if (view === "tasks") {
              await page.locator("[data-task-open]").first().click();
              await page.locator("#close-evidence").waitFor();
              const current = await geometry(".evidence-dialog, .detail-header, .detail-content, .detail-footer");
              detail ??= current;
              assert.deepEqual(current, detail, `task detail moved in ${theme.id}`);
              assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).scrollbarGutter), "stable", "the page keeps its gutter while the backdrop covers the full viewport");
              assert.equal(await page.locator("#evidence-modal").evaluate(node => Math.round(node.getBoundingClientRect().width)), await page.evaluate(() => innerWidth));
              assert.equal(await page.locator(".evidence-dialog").evaluate(node => getComputedStyle(node).backgroundColor), await page.evaluate(() => getComputedStyle(document.querySelector(".task-card")!).backgroundColor));
              await page.locator(".detail-close").click();
              await page.locator("#new-candidate").click();
              const form = await geometry("#modal .modal, #modal .modal-head, #modal form, #modal .custom-select-trigger");
              creation ??= form;
              assert.deepEqual(form, creation, `new task moved in ${theme.id}`);
              await page.locator("#modal .close").click();
            }
          }
          await page.reload({ waitUntil: "networkidle" });
          assert.equal(await page.locator(".platform-theme > button").textContent(), THEMES.at(-1)!.name);
        }
      }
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
      page.on("request", request => { if (request.url().endsWith("/management/board")) boardReads++; if (/\/(order|move)$/.test(request.url())) orderWrites++; });
      await page.goto(base + "/management#tasks", { waitUntil: "networkidle" });
      assert.equal(boardReads, 1, "mounting the legacy dialogs must not fetch the board again");
      const original = (await service.board()).candidates.filter(value => value.projectId !== studio.id).map(value => value.id);
      const last = page.locator(`[data-task-id="${original[2]}"]`);
      await last.evaluate(node => { (node as HTMLElement).dataset.identity = "preserved"; });
      const handle = last.locator(".task-sort-handle");
      await handle.focus();
      await handle.press("Alt+ArrowUp");
      await page.waitForFunction(id => { const card = document.querySelector(`[data-task-id="${id}"]`); return card && document.querySelectorAll(`.task-card[data-project-id="${card.getAttribute("data-project-id")}"]`)[1] === card; }, original[2]);
      assert.equal(await last.getAttribute("data-identity"), "preserved");
      assert.equal(await handle.evaluate(node => node === document.activeElement), true);
      await page.locator(".project-switcher-trigger").click();
      await page.locator('[data-project-drag="Neewer Studio"]').click();
      await page.locator(`[data-task-id="${task.id}"]`).evaluate(node => { (node as HTMLElement).dataset.identity = "rename-survives"; });
      await page.locator('.platform-sidebar a[href="#settings"]').click();
      await page.locator("#settings-platform > summary").click();
      await page.locator(`[data-project-rename="${studio.id}"]`).click();
      await page.getByRole("textbox", { name: "输入项目名称" }).fill("Studio 新名称");
      await page.getByRole("textbox", { name: "输入项目名称" }).press("Enter");
      await page.locator(`[data-project-rename="${studio.id}"]`).filter({ hasText: "Studio 新名称" }).waitFor();
      await page.locator('.platform-sidebar a[href="#tasks"]').click();
      assert.equal(await page.locator("#project-workspace-title").innerText(), "Studio 新名称");
      assert.equal(await page.locator(`[data-task-id="${task.id}"]`).getAttribute("data-identity"), "rename-survives");
      await page.locator(".project-switcher-trigger").click();
      const project = page.locator(`.project-switcher-item[data-project-id="${studio.id}"]`);
      await project.waitFor({ state: "visible" });
      await project.focus();
      await project.press("Alt+ArrowUp");
      await page.waitForFunction(id => document.querySelector(".project-switcher-item[data-project-drag]")?.getAttribute("data-project-id") === id, studio.id);
      assert.equal(await page.locator("#project-workspace-title").innerText(), "Studio 新名称");
      assert.equal(await project.evaluate(node => node === document.activeElement), true);
      assert.equal(orderWrites, 2);
      await project.press("Alt+ArrowUp"); // First item cannot move further up.
      assert.equal(orderWrites, 2);
      await page.keyboard.press("Escape");
      await page.locator('.platform-sidebar a[href="#settings"]').click();
      await page.locator("#settings-platform").waitFor({ state: "visible" });
      assert.equal(await page.locator("[data-group-drag]").first().getAttribute("data-group-drag"), "Studio 新名称");
      assert.deepEqual(f.errors, []);
    } finally { await f.close(); }
  });

  it("keeps concurrent additions during relative sorting and prevents duplicate sorting while saving", async () => {
    const f = await fixture();
    try {
      const { page, base, service } = f;
      await page.goto(base + "/management#tasks", { waitUntil: "networkidle" });
      const before = await service.board(), home = before.projects.find(project => project.name === "Neewer Home")!;
      const ids = before.candidates.map(task => task.id);
      const added = await service.createCandidate({ projectId: home.id, title: "其他窗口新建", owner: "主责", linkedTargets: home.targets });
      await page.locator(`[data-task-id="${ids[2]}"] .task-sort-handle`).dragTo(page.locator(`[data-task-id="${ids[0]}"]`));
      await page.waitForFunction(() => document.querySelector("#notice")?.textContent?.includes("任务顺序已保存"));
      assert.deepEqual((await service.board()).candidates.map(task => task.id), [ids[2], ids[0], ids[1], added.id]);
      assert.equal(await page.locator("[data-task-id]").count(), 4);
      let release!: () => void;
      const gate = new Promise<void>(resolve => { release = resolve; });
      const writes: { projectId: string; id: string; anchorId: string; placement: string }[] = [];
      await page.route("**/api/v1/management/tasks/move", async route => { writes.push(route.request().postDataJSON()); await gate; await route.continue(); });
      const last = page.locator(`[data-task-id="${added.id}"]`);
      await last.locator(".task-sort-handle").dragTo(page.locator(`[data-task-id="${ids[0]}"]`));
      await page.waitForFunction(() => document.querySelector("#execution")?.getAttribute("aria-busy") === "true");
      assert.equal(await last.locator(".task-sort-handle").getAttribute("draggable"), "false");
      await last.locator(".task-sort-handle").press("Alt+ArrowUp");
      assert.equal(writes.length, 1);
      assert.deepEqual(writes[0], { projectId: "", id: added.id, anchorId: ids[0], placement: "before" });
      release();
      await page.waitForFunction(id => document.querySelectorAll("[data-task-id]")[1]?.getAttribute("data-task-id") === id, added.id);
      assert.deepEqual((await service.board()).candidates.map(task => task.id), [ids[2], added.id, ids[0], ids[1]]);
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
      await page.locator('[data-detail-tab="requirement"]').click();
      await page.locator("#requirement-summary").fill("取消确认后保留的草稿");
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
      assert.equal(await page.locator("#requirement-summary").inputValue(), "取消确认后保留的草稿");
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
      const { page, base } = f;
      await page.goto(base + "/management#settings", { waitUntil: "networkidle" });
      await page.locator("#settings-platform > summary").click();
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

  it("keeps the task toolbar geometry stable while the board refreshes", async () => {
    const f = await fixture();
    let release: (() => void) | undefined;
    try {
      const { page, base } = f;
      await page.goto(base + "/management#tasks", { waitUntil: "networkidle" });
      const box = async (selector: string) => {
        const value = await page.locator(selector).boundingBox();
        assert.ok(value, `${selector} should be visible`);
        return value;
      };
      const before = await Promise.all([
        box(".platform-topbar"),
        box(".platform-toolbar"),
        box("#refresh"),
        box("#new-candidate"),
        box(".platform-theme > button"),
        box(".platform-account-trigger"),
      ]);
      assert.ok(before.slice(2).every(value => value.height === 44 && value.y === before[2]!.y), "toolbar controls share one height and vertical alignment");
      assert.equal(before[2]!.width, before[3]!.width, "refresh and create-task actions have equal widths");
      const gate = new Promise<void>(resolve => { release = resolve; });
      await page.route("**/api/v1/management/board", async route => {
        await gate;
        await route.continue();
      }, { times: 1 });
      await page.evaluate(() => document.querySelector<HTMLButtonElement>("#refresh")?.click());
      await page.waitForFunction(() => document.querySelector("#refresh")?.getAttribute("data-loading") === "true");
      const during = await Promise.all([
        box(".platform-topbar"),
        box(".platform-toolbar"),
        box("#refresh"),
        box("#new-candidate"),
        box(".platform-theme > button"),
        box(".platform-account-trigger"),
      ]);
      assert.deepEqual(during, before, "refreshing must not move or resize the task toolbar");
      release?.();
      await page.waitForFunction(() => !document.querySelector("#refresh")?.hasAttribute("data-loading"));
      assert.deepEqual(await box(".platform-toolbar"), before[1]);
      assert.deepEqual(f.errors, []);
    } finally {
      release?.();
      await f.close();
    }
  });

  it("creates a task with exact selected fields, changes projects without layout shifts and preserves an empty platform selection", async () => {
    const f = await fixture();
    try {
      const { page, base, service } = f;
      await page.goto(base + "/management#tasks", { waitUntil: "networkidle" });
      const before = await service.board(), studio = before.projects.find(project => project.name === "Neewer Studio")!;
      await page.locator("#new-candidate").click();
      const frame = await page.locator("#modal .modal").boundingBox();
      assert.equal(await page.locator('#candidate-form input[type="file"]').count(), 0);
      await page.locator("#project-id-select .custom-select-trigger").press("ArrowDown");
      await page.keyboard.press("End");
      await page.keyboard.press("Enter");
      assert.equal(await page.locator("#project-id").inputValue(), studio.id);
      assert.deepEqual(await page.locator("#modal .modal").boundingBox(), frame);
      assert.deepEqual(await page.locator("#candidate-apps input").evaluateAll(nodes => nodes.map(node => (node as HTMLInputElement).value)), ["studio-windows"]);
      await page.locator("#candidate-title").fill("完整任务录入");
      await page.locator("#candidate-task-type-select .custom-select-trigger").click();
      await page.locator('#candidate-task-type-select [data-value="系统兼容"]').click();
      await page.locator("#candidate-owner-select .custom-select-trigger").click();
      await page.locator('#candidate-owner-options [data-person-id="tester-1"]').click();
      await page.locator("#candidate-supports-select .custom-select-trigger").click();
      await page.locator('#candidate-supports-options [data-person-id="tester-2"]').click();
      await page.keyboard.press("Escape");
      assert.equal(await page.locator("#modal").isVisible(), true);
      await page.locator("#candidate-developers-select .custom-select-trigger").click();
      await page.locator('#candidate-developers-options [data-person-id="developer-1"]').click();
      await page.locator("#candidate-developers-select [data-personnel-done]").click();
      await page.locator("#candidate-priority-select .custom-select-trigger").click();
      await page.locator('#candidate-priority-select [data-value="P3"]').click();
      await page.locator("#candidate-apps input").uncheck();
      await page.locator('#candidate-form button[type="submit"]').click();
      await page.locator("#modal").waitFor({ state: "hidden" });
      await page.getByRole("heading", { name: "完整任务录入", exact: true }).waitFor();
      const after = await service.board(), created = after.candidates.find(task => task.title === "完整任务录入")!;
      assert.equal(created.projectId, studio.id);
      assert.equal(created.taskType, "系统兼容");
      assert.equal(created.priority, "P3");
      assert.equal(created.owner, "林悦");
      assert.deepEqual(created.testSupports, ["陈晨"]);
      assert.deepEqual(created.developers, ["王浩"]);
      assert.equal(created.plannedSubmitDate, undefined);
      assert.equal(created.plannedCompletionDate, undefined);
      assert.equal(created.actualCompletionDate, undefined);
      assert.deepEqual(created.linkedTargets, []);
      assert.equal(created.currentProgress, "to-submit");
      assert.deepEqual(after.candidates.filter(task => task.id !== created.id).map(task => task.id), before.candidates.map(task => task.id));
      assert.equal(await page.evaluate(() => document.activeElement?.id), "new-candidate");
      assert.deepEqual(f.errors, []);
    } finally { await f.close(); }
  });

  it("matches pinyin and initials in new-task and configured-person searches", async () => {
    const f = await fixture();
    try {
      const { page, base } = f;
      await page.goto(base + "/management#tasks", { waitUntil: "networkidle" });
      await page.locator("#new-candidate").click();
      await page.locator("#candidate-owner-select .custom-select-trigger").click();
      const ownerSearch = page.locator("#candidate-owner-select .personnel-search input");
      await ownerSearch.fill("linyue");
      assert.equal(await page.locator("#candidate-owner-options [role=option]").count(), 1);
      assert.equal(await page.locator("#candidate-owner-options .select-option-copy > span").first().innerText(), "林悦");
      await ownerSearch.fill("ly");
      assert.equal(await page.locator("#candidate-owner-options [role=option]").count(), 1);
      await page.locator("#candidate-owner-options [role=option]").first().click();
      await page.locator("#cancel-modal").click();
      await page.goto(base + "/management#settings", { waitUntil: "networkidle" });
      await page.locator("#settings-personnel > summary").click();
      await page.locator("#personnel-search").fill("ly");
      assert.equal(await page.locator("[data-personnel-entry]").count(), 1);
      assert.match(await page.locator("[data-personnel-entry]").innerText(), /林悦/);
      assert.deepEqual(f.errors, []);
    } finally { await f.close(); }
  });

  it("prevents repeated creation while pending and distinguishes creation success from a failed refresh", async () => {
    const f = await fixture();
    let release!: () => void;
    try {
      const { page, base, service } = f;
      await page.goto(base + "/management#tasks", { waitUntil: "networkidle" });
      await page.locator("#new-candidate").click();
      await page.locator("#project-id-select .custom-select-trigger").click();
      await page.locator("#project-id-select [data-value]").first().click();
      await page.locator("#candidate-title").fill("仅创建一次");
      await page.locator("#candidate-owner-select .custom-select-trigger").click();
      await page.locator('#candidate-owner-options [data-person-id="tester-1"]').click();
      const gate = new Promise<void>(resolve => { release = resolve; });
      let count = 0;
      await page.route("**/api/v1/management/tasks", async route => { count++; await gate; await route.continue(); });
      await page.route("**/api/v1/management/board", route => route.fulfill({ json: { invalid: true } }), { times: 1 });
      await page.locator('#candidate-form button[type="submit"]').click();
      await page.waitForFunction(() => document.querySelector("#candidate-form")?.getAttribute("aria-busy") === "true");
      await page.locator("#candidate-form").dispatchEvent("submit");
      assert.equal(await page.locator("#candidate-title").isDisabled(), true);
      assert.equal(await page.locator("#cancel-modal").isDisabled(), true);
      await page.keyboard.press("Escape");
      assert.equal(await page.locator("#modal").isVisible(), true);
      assert.equal(count, 1);
      release();
      await page.locator("#modal").waitFor({ state: "hidden" });
      await page.waitForFunction(() => document.querySelector("#notice")?.textContent?.includes("任务已提交，列表暂未刷新"));
      assert.equal((await service.board()).candidates.filter(task => task.title === "仅创建一次").length, 1);
      await page.locator("#refresh").click();
      await page.getByRole("heading", { name: "仅创建一次", exact: true }).waitFor();
      assert.equal(count, 1);
      await page.locator("#new-candidate").click();
      assert.equal(await page.locator("#candidate-title").inputValue(), "");
      assert.equal(await page.locator("#candidate-owner").inputValue(), "");
      assert.deepEqual(f.errors, []);
    } finally { release?.(); await f.close(); }
  });

  it("reconciles removed configuration without changing the draft project or reselecting unchecked platforms", async () => {
    const f = await fixture();
    try {
      const { page, base, service, repository } = f;
      await page.goto(base + "/management#tasks", { waitUntil: "networkidle" });
      await page.locator("#new-candidate").click();
      await page.locator("#project-id-select .custom-select-trigger").click();
      await page.locator("#project-id-select [data-value]").first().click();
      await page.locator("#candidate-title").fill("配置变动时保留");
      await page.locator("#candidate-owner-select .custom-select-trigger").click();
      await page.locator('#candidate-owner-options [data-person-id="tester-1"]').click();
      await page.locator('#candidate-apps input[value="home-ios"]').uncheck();
      const refresh = async () => {
        await Promise.all([page.waitForResponse("**/api/v1/management/board"), page.evaluate(() => document.querySelector<HTMLButtonElement>("#refresh")?.click())]);
      };
      await refresh();
      assert.equal(await page.locator('#candidate-apps input[value="home-ios"]').isChecked(), false);
      await repository.savePersonnel((await repository.listPersonnel()).map(person => person.id === "tester-1" ? { ...person, enabled: false } : person));
      await refresh();
      await page.waitForFunction(() => (document.querySelector("#candidate-owner") as HTMLInputElement).value === "");
      const studio = (await service.board()).projects.find(project => project.name === "Neewer Studio")!;
      await page.locator("#project-id-select .custom-select-trigger").click();
      await page.locator(`#project-id-select [data-value="${studio.id}"]`).click();
      await service.deleteProject(studio.id);
      await refresh();
      await page.waitForFunction(() => (document.querySelector("#project-id") as HTMLInputElement).value === "");
      assert.equal(await page.locator("#candidate-title").inputValue(), "配置变动时保留");
      await page.locator('#candidate-form button[type="submit"]').click();
      assert.equal((await service.board()).candidates.length, 3);
      assert.equal(await page.locator("#project-id-select .custom-select-trigger").getAttribute("aria-invalid"), "true");
      assert.equal(await page.locator("#candidate-apps input").count(), 0);
      assert.deepEqual(f.errors, []);
    } finally { await f.close(); }
  });

  it("does not offer a duplicate submission after a successful create with an unreadable response", async () => {
    const f = await fixture();
    try {
      const { page, base, service } = f;
      await page.goto(base + "/management#tasks", { waitUntil: "networkidle" });
      let writes = 0;
      await page.route("**/api/v1/management/tasks", async route => { writes++; await route.fetch(); await route.fulfill({ status: 201, contentType: "application/json", body: "{" }); });
      await page.locator("#new-candidate").click();
      await page.locator("#project-id-select .custom-select-trigger").click();
      await page.locator("#project-id-select [data-value]").first().click();
      await page.locator("#candidate-title").fill("创建响应损坏");
      await page.locator("#candidate-owner-select .custom-select-trigger").click();
      await page.locator('#candidate-owner-options [data-person-id="tester-1"]').click();
      await page.locator('#candidate-form button[type="submit"]').click();
      await page.locator("#modal").waitFor({ state: "hidden" });
      await page.waitForFunction(() => document.querySelector("#notice")?.textContent?.includes("创建响应未完整返回"));
      await page.getByRole("heading", { name: "创建响应损坏", exact: true }).waitFor();
      assert.equal(writes, 1);
      assert.equal((await service.board()).candidates.filter(task => task.title === "创建响应损坏").length, 1);
      assert.deepEqual(f.errors, []);
    } finally { await f.close(); }
  });
});
