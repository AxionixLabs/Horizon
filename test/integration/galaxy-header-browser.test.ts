import { createTestReportsModule } from "../../src/test-reports/module.js";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { after, before, describe, it } from "node:test";
import { chromium, type Browser, type Page } from "playwright-core";
import { createRelayApplication } from "../../src/application.js";
import { createRelayHttpServer } from "../helpers/authenticated-server.js";
import { createManagementUiModule } from "../../src/management-ui/module.js";
import { createReleaseTestingModule } from "../../src/release-testing/module.js";
import { InMemoryReleaseTestingRepository } from "../../src/release-testing/repository.js";
import { ReleaseTestingService } from "../../src/release-testing/service.js";
import { listenForBrowser } from "../helpers/browser-server.js";
import { installGalaxyClock } from "../helpers/galaxy-clock.js";
import { beijingDay, dailySkyIndex } from "../../frontend/features/task-header/galaxy/model/daily-sky.js";
import { skies } from "../../frontend/features/task-header/galaxy/render/backgrounds.js";

const executablePath = [chromium.executablePath(), "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "C:/Program Files/Google/Chrome/Application/chrome.exe", "/usr/bin/chromium"].find(existsSync);

declare global {
  interface Window {
    galaxyDraws: Record<string, { source: number[]; args: number[] }>;
    galaxyFrames: number;
    galaxyAdvance: (frames: number) => number;
  }
}

describe("production galaxy header", { skip: !executablePath }, () => {
  let browser: Browser;
  before(async () => { browser = await chromium.launch({ executablePath, headless: true }); });
  after(async () => { await browser?.close(); });
  const settle = (page: Page) => page.waitForTimeout(550);
  const expand = async (page: Page) => {
    await page.getByRole("button", { name: "展开门头", exact: true }).click();
    await page.locator(".galaxy-space, .task-header-unavailable strong").waitFor();
    await settle(page);
  };
  async function images(page: Page, prefix = "A") {
    return page.evaluate(prefix => Array.from({ length: 7 }, (_, i) => {
      const canvas = document.createElement("canvas"); canvas.width = i % 2 ? 160 : 128; canvas.height = i % 2 ? 96 : 128;
      const c = canvas.getContext("2d")!;
      c.fillStyle = ["#277eff", "#1485a5", "#475467", "#2563af", "#b76c37", "#498979", "#716597"][i]!;
      c.fillRect(0, 0, canvas.width, canvas.height); c.fillStyle = "#fff"; c.font = "bold 50px sans-serif";
      c.textAlign = "center"; c.textBaseline = "middle"; c.fillText(`${prefix}${i + 1}`, canvas.width / 2, canvas.height / 2);
      return canvas.toDataURL("image/png");
    }), prefix);
  }
  async function fixture(options: { empty?: boolean; motion?: boolean; attention?: boolean; prepare?: (page: Page) => Promise<void> } = {}) {
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, reducedMotion: options.motion ? "no-preference" : "reduce" });
    const page = await context.newPage(); page.setDefaultTimeout(10000);
    const logos = await images(page);
    const repository = new InMemoryReleaseTestingRepository(), service = new ReleaseTestingService(repository);
    if (!options.empty) {
      await service.saveTargets(["Neewer Home", "Neewer Studio", "Neewer Flash", "Neewer Teleprompter", "Neewer Mic", "Neewer Control Center", "Neewer Studio Tablet"].map((name, i) => ({ id: `target-${i}`, name, platform: "ios", kind: "app" as const, enabled: true })));
      const projects = (await service.board()).projects;
      for (const [i, project] of projects.entries()) await service.updateProject(project.id, { logoDataUrl: logos[i] });
      for (const name of ["ERP Q7", "ERP Q8", "ERP Q9", "智能客服"]) await service.createProject({ name, owner: "负责人", business: "web", targets: ["target-0"] });
      for (let i = 1; i <= 6; i++) await service.createProject({ name: `效能 ${i}`, owner: "负责人", business: "productivity", targets: ["target-0"] });
      for (const name of ["Neewer Home", "Neewer Studio", "ERP Q7"]) {
        const project = (await service.board()).projects.find(project => project.name === name)!;
        await service.createCandidate({ projectId: project.id, title: `${name}连接回归`, owner: "负责人", linkedTargets: project.targets });
      }
    }
    if (options.attention) {
      const board = await service.board(), home = board.candidates.find(task => task.title.startsWith("Neewer Home"))!;
      await service.saveTargets([...board.targets,
        { id: "home-android", name: "Neewer Home", kind: "app", platform: "android", enabled: true },
        { id: "home-server", name: "Neewer Home", kind: "server", platform: "server", enabled: true },
      ]);
      const initial = home.targetProgress!["target-0"]!;
      home.linkedTargets = ["target-0", "home-android", "home-server"];
      home.targetProgress = {
        "target-0": { ...structuredClone(initial), currentProgress: "test-running", progressStatus: "blocked", blockers: ["登录重连后无法恢复设备状态"] },
        "home-android": { ...structuredClone(initial), currentProgress: "pre-release-running", progressStatus: "paused", blockers: ["插入紧急需求，等待恢复测试"] },
        "home-server": { ...structuredClone(initial), currentProgress: "install-running", progressStatus: "completed", progressPercent: 100 },
      };
      await repository.saveCandidate(home);
      const studio = board.candidates.find(task => task.title.startsWith("Neewer Studio"))!;
      studio.targetProgress!["target-1"]!.currentProgress = "pre-release-running";
      studio.targetProgress!["target-1"]!.progressStatus = "completed";
      await repository.saveCandidate(studio);
      const erp = board.candidates.find(task => task.title.startsWith("ERP"))!;
      erp.targetProgress!["target-0"]!.currentProgress = "release-flow";
      erp.targetProgress!["target-0"]!.releaseState = "pending-signature";
      await repository.saveCandidate(erp);
    }
    const app = createRelayApplication([createManagementUiModule(), createReleaseTestingModule(repository), createTestReportsModule({ releaseRepository: repository })]);
    await app.initialize();
    const server = createRelayHttpServer({ releaseId: "galaxy-test", access: { trustedWebhookIps: [] }, notificationQueue: { driver: "inline" } }, app);
    const base = await listenForBrowser(server), errors: string[] = [], requests: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    page.on("request", request => requests.push(request.url()));
    await page.addInitScript(() => {
      window.galaxyDraws = {}; window.galaxyFrames = 0;
      const draw = CanvasRenderingContext2D.prototype.drawImage;
      CanvasRenderingContext2D.prototype.drawImage = function (this: CanvasRenderingContext2D, image: CanvasImageSource, ...args: number[]) {
        if (this.canvas.parentElement?.classList.contains("galaxy-system")) window.galaxyFrames++;
        if (image instanceof HTMLImageElement && image.src.startsWith("data:image/png")) window.galaxyDraws[image.src] = { source: [image.naturalWidth, image.naturalHeight], args };
        Reflect.apply(draw, this, [image, ...args]);
      } as typeof draw;
    });
    await options.prepare?.(page);
    await page.goto(base + "/management#tasks", { waitUntil: "networkidle" });
    return { page, service, repository, logos, errors, requests, async close() { await context.close(); server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); await app.dispose(); } };
  }

  it("loads only today's sky, keeps the date stable while open and renders all six daily skies on desktop and mobile", async () => {
    const firstDay = Math.floor(beijingDay(Date.parse("2026-11-30T04:00:00Z")) / skies.length) * skies.length;
    const atNoon = (day: number) => new Date(day * 86_400_000 + 4 * 3_600_000);
    const f = await fixture({ prepare: page => page.clock.setFixedTime(atNoon(firstDay)) });
    try {
      const { page, requests } = f;
      const backgroundRequests = () => requests.filter(url => /galaxy-background-.*\.webp/.test(url));
      assert.equal(backgroundRequests().length, 0, "folded entry does not preload backgrounds");
      await mkdir(".artifacts/daily-sky", { recursive: true });
      for (let offset = 0; offset < skies.length; offset++) {
        const day = firstDay + offset, sky = skies[dailySkyIndex(day, skies.length)]!;
        await page.clock.setFixedTime(atNoon(day));
        await expand(page);
        await page.waitForFunction(id => document.querySelector(`.galaxy-background[data-sky="${id}"]`)?.getAttribute("data-ready") === "true", sky.id);
        assert.equal(await page.locator(".galaxy-background").count(), 1, "only one decoded layer remains with reduced motion");
        assert.equal(await page.locator(".galaxy-credit a").first().innerText(), sky.credit);
        assert.equal(await page.locator(".galaxy-credit a").first().getAttribute("href"), sky.source);
        if (offset === 0) {
          assert.equal(backgroundRequests().length, 1, "no eager downloads of the other dates or resolutions");
          await page.locator("#refresh").click(); await settle(page);
          await page.getByRole("button", { name: "关闭提示", exact: true }).click();
          assert.equal(await page.locator(".galaxy-background").getAttribute("data-sky"), sky.id);
          await page.clock.setFixedTime(atNoon(day + 1)); await settle(page);
          assert.equal(await page.locator(".galaxy-background").getAttribute("data-sky"), sky.id, "crossing midnight does not replace an open scene");
          await page.clock.setFixedTime(atNoon(day));
        }
        await page.locator(".galaxy-scene").screenshot({ path: `.artifacts/daily-sky/desktop-${sky.id}.png` });
        await page.setViewportSize({ width: 390, height: 1000 });
        await page.waitForFunction(() => {
          const image = document.querySelector<HTMLImageElement>(".galaxy-background");
          return image?.complete && image.naturalWidth > 0 && image.currentSrc.includes("portrait-720");
        });
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
        const credit = await page.locator(".galaxy-credit").boundingBox();
        assert.ok(credit && credit.x >= 0 && credit.x + credit.width <= 390);
        await page.locator(".galaxy-scene").screenshot({ path: `.artifacts/daily-sky/mobile-${sky.id}.png` });
        await page.getByRole("button", { name: "收起门头", exact: true }).click(); await settle(page);
        await page.setViewportSize({ width: 1440, height: 1000 });
      }
      assert.deepEqual(f.errors, []);
    } finally { await f.close(); }
  });

  it("retains the displayed sky during slow or failed daily loads and releases the old layer after crossfade", async () => {
    const day = beijingDay(Date.parse("2026-11-30T04:00:00Z"));
    const atNoon = (day: number) => new Date(day * 86_400_000 + 4 * 3_600_000);
    let release = () => {};
    const gate = new Promise<void>(resolve => { release = resolve; });
    const f = await fixture({ motion: true, prepare: page => page.clock.setFixedTime(atNoon(day)) });
    try {
      const { page } = f;
      await expand(page);
      await page.waitForFunction(() => document.querySelector(".galaxy-scene")?.getAttribute("data-background-state") === "ready");
      const original = await page.locator(".galaxy-background").getAttribute("data-sky"), credit = await page.locator(".galaxy-credit").innerText();
      const bounds = await page.locator(".galaxy-scene").boundingBox();
      const next = skies[dailySkyIndex(day + 1, skies.length)]!;
      const pattern = next.id === "milky-way" ? "**/assets/galaxy-background-2560-*.webp" : `**/assets/galaxy-background-${next.id}-*.webp`;
      await page.route(pattern, async route => { await gate; await route.continue(); });
      await page.getByRole("button", { name: "收起门头", exact: true }).click();
      await page.clock.setFixedTime(atNoon(day + 1)); await expand(page);
      assert.equal(await page.locator(".galaxy-background[data-ready=true]").getAttribute("data-sky"), original);
      assert.equal(await page.locator(".galaxy-credit").innerText(), credit);
      assert.deepEqual(await page.locator(".galaxy-scene").boundingBox(), bounds);
      release();
      await page.waitForFunction(id => document.querySelector(`.galaxy-background[data-sky="${id}"]`)?.getAttribute("data-ready") === "true", next.id);
      await page.waitForFunction(() => document.querySelectorAll(".galaxy-background").length === 1);
      assert.equal(await page.locator(".galaxy-background").getAttribute("data-sky"), next.id);
      await page.unroute(pattern);
      await page.route("**/assets/galaxy-background-*.webp", route => route.abort());
      await page.getByRole("button", { name: "收起门头", exact: true }).click();
      await page.clock.setFixedTime(atNoon(day + 2)); await expand(page);
      await page.waitForFunction(() => document.querySelector(".galaxy-scene")?.getAttribute("data-background-state") === "ready");
      assert.equal(await page.locator(".galaxy-background").getAttribute("data-sky"), next.id, "failure keeps the last successfully decoded image");
      assert.equal(await page.locator(".galaxy-credit a").first().innerText(), next.credit);
      assert.deepEqual(await page.locator(".galaxy-scene").boundingBox(), bounds);
      assert.deepEqual(f.errors, []);
    } finally { release(); await f.close(); }
  });

  it("falls back to the original Milky Way once when today's first image fails", async () => {
    let day = beijingDay(Date.parse("2026-11-30T04:00:00Z"));
    while (dailySkyIndex(day, skies.length) === 0) day++;
    const sky = skies[dailySkyIndex(day, skies.length)]!;
    const f = await fixture({ prepare: async page => {
      await page.clock.setFixedTime(new Date(day * 86_400_000 + 4 * 3_600_000));
      await page.route(`**/assets/galaxy-background-${sky.id}-*.webp`, route => route.abort());
    } });
    try {
      await expand(f.page);
      await f.page.waitForFunction(() => document.querySelector(".galaxy-scene")?.getAttribute("data-background-state") === "ready");
      assert.equal(await f.page.locator(".galaxy-background").getAttribute("data-sky"), "milky-way");
      assert.equal(await f.page.locator(".galaxy-credit a").first().innerText(), skies[0].credit);
      const requested = f.requests.filter(url => /galaxy-background-.*\.webp/.test(url));
      assert.equal(new Set(requested).size, 2, "only the failed choice and original fallback are requested");
      await settle(f.page);
      assert.equal(f.requests.filter(url => /galaxy-background-.*\.webp/.test(url)).length, requested.length, "no application retry loop after fallback");
      assert.deepEqual(f.errors, []);
    } finally { await f.close(); }
  });

  it("opens the configured black-hole page without queue counts or changing scope", async () => {
    const f = await fixture({ attention: true });
    try {
      const { page, service, repository } = f;
      const before = await service.board(), studio = before.projects.find(project => project.name === "Neewer Studio")!;
      await expand(page);
      const hole = page.locator(".galaxy-black-hole"), popup = page.getByRole("dialog", { name: "注意队列", exact: true });
      assert.equal(await hole.getAttribute("href"), "https://api.appserverx.com/");
      assert.doesNotMatch(await hole.getAttribute("aria-label") ?? "", /队列|任务/);
      assert.equal(await hole.innerText(), "", "no permanent caption");
      await page.locator(`[data-node="project:${studio.id}"]`).focus();
      await page.keyboard.press("Enter");
      await page.waitForFunction(() => document.querySelectorAll(".task-card").length === 1);
      const layout = await page.locator(".task-catalog-results").boundingBox();
      await page.locator(".task-hero-toggle").focus();
      const focused = await page.evaluate(() => document.activeElement?.className);
      await hole.hover();
      const label = page.locator(".galaxy-annotation.is-visible");
      await label.getByText("AppServerX", { exact: true }).waitFor();
      assert.equal(await hole.getAttribute("title"), null, "the black hole has no native name tooltip");
      assert.equal(await popup.count(), 0);
      assert.equal(await page.evaluate(() => document.activeElement?.className), focused);
      assert.deepEqual(await page.locator(".task-catalog-results").boundingBox(), layout);
      await mkdir(".artifacts/galaxy-black-hole", { recursive: true });
      await page.locator(".galaxy-scene").screenshot({ path: ".artifacts/galaxy-black-hole/hover-desktop.png" });
      await page.context().route("https://api.appserverx.com/**", route => route.fulfill({ body: "API destination" }));
      const opened = page.context().waitForEvent("page"); await hole.click();
      const destination = await opened; await destination.waitForLoadState(); assert.equal(destination.url(), "https://api.appserverx.com/"); await destination.close();
      assert.equal(await popup.count(), 0, "the external link never opens the queue card");
      await page.locator(".task-hero-toggle").focus(); await page.mouse.move(0, 0); await label.waitFor({ state: "hidden" });
      assert.equal(await page.locator(".task-card").count(), 1);
      assert.deepEqual((await service.board()).candidates, before.candidates);
      // Task changes do not replace the external destination with a queue count.
      const home = before.candidates.find(task => task.title.startsWith("Neewer Home"))!;
      for (const progress of Object.values(home.targetProgress!)) { progress.progressStatus = "in-progress"; progress.blockers = []; }
      await repository.saveCandidate(home); await page.locator("#refresh").click();
      await hole.hover(); await label.getByText("AppServerX", { exact: true }).waitFor();
      await page.locator(".attention-trigger").click(); await popup.waitFor();
      await page.waitForFunction(() => document.querySelectorAll(".attention-task").length === 1);
      assert.match(await popup.locator(".attention-heading p").innerText(), /Neewer Studio/);
      await page.keyboard.press("Escape");
      assert.deepEqual(f.errors, []);
    } finally { await f.close(); }
  });

  it("holds only the black-hole disk and disruption on hover and resumes without skipping the event", async () => {
    const f = await fixture({ motion: true, attention: true, prepare: installGalaxyClock });
    try {
      const { page } = f; await expand(page); await page.mouse.move(0, 0); await page.locator(".task-hero-toggle").focus();
      const debris = page.locator(".galaxy-tidal-debris");
      const hasPixels = () => debris.evaluate((canvas: HTMLCanvasElement) => canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height).data.some((value, index) => index % 4 === 3 && value > 10));
      for (let i = 0; i < 40 && !await hasPixels(); i++) await page.evaluate(() => window.galaxyAdvance(25));
      assert.ok(await hasPixels(), "the production director eventually schedules a background star");
      await page.evaluate(() => window.galaxyAdvance(150));
      const pixels = () => debris.evaluate((canvas: HTMLCanvasElement) => canvas.toDataURL());
      await pixels(); const burst = await pixels();
      await mkdir(".artifacts/galaxy-black-hole", { recursive: true });
      await page.locator(".galaxy-scene").screenshot({ path: ".artifacts/galaxy-black-hole/burst-production.png" });
      const core = () => page.locator(".galaxy-black-hole-core").evaluate((canvas: HTMLCanvasElement) => canvas.toDataURL());
      await page.locator(".galaxy-black-hole").hover();
      await page.evaluate(() => window.galaxyAdvance(2));
      const disk = await core(), frames = await page.evaluate(() => window.galaxyFrames);
      await page.evaluate(() => window.galaxyAdvance(200));
      assert.equal(await pixels(), burst, "hover does not age or dim the burst");
      assert.equal(await core(), disk, "the disk freezes together with its jets");
      assert.ok(await page.evaluate(() => window.galaxyFrames) > frames, "other galaxies keep rendering");
      assert.equal(await page.locator(".attention-popover").count(), 0);
      await page.mouse.move(0, 0);
      await page.evaluate(() => window.galaxyAdvance(5)); assert.notEqual(await pixels(), burst);
      const planet = page.locator('[data-node]').first();
      await planet.hover(); await page.evaluate(() => window.galaxyAdvance(2));
      const planetPosition = await planet.getAttribute("style"), diskDuringGalaxyHold = await core();
      await page.evaluate(() => window.galaxyAdvance(10));
      assert.equal(await planet.getAttribute("style"), planetPosition, "the inspected galaxy stays still");
      assert.notEqual(await core(), diskDuringGalaxyHold, "inspecting a galaxy does not stop the black hole");
      await page.mouse.move(0, 0);
      await page.getByRole("button", { name: "暂停动态", exact: true }).click(); await page.evaluate(() => window.galaxyAdvance(2));
      const held = await pixels(); await page.evaluate(() => window.galaxyAdvance(200)); assert.equal(await pixels(), held);
      await page.emulateMedia({ reducedMotion: "reduce" }); await settle(page); await page.evaluate(() => window.galaxyAdvance(2));
      assert.equal(await hasPixels(), false);
      assert.deepEqual(await debris.evaluate((canvas: HTMLCanvasElement) => [canvas.width, canvas.height]), [750, 900]);
      assert.deepEqual(f.errors, []);
    } finally { await f.close(); }
  });

  it("holds black-hole motion on pause and folds, supports empty queues and fits narrow viewports", async () => {
    const f = await fixture({ empty: true, motion: true });
    try {
      const { page } = f;
      await expand(page); await page.mouse.move(0, 0); await page.locator(".task-hero-toggle").focus();
      const hole = page.locator(".galaxy-black-hole"), pixels = () => hole.locator(".galaxy-black-hole-core").evaluate((canvas: HTMLCanvasElement) => canvas.toDataURL());
      const first = await pixels(); await settle(page); assert.notEqual(await pixels(), first);
      await page.getByRole("button", { name: "暂停动态", exact: true }).click(); await settle(page);
      const held = await pixels(); await settle(page); assert.equal(await pixels(), held);
      await page.getByRole("button", { name: "开启动效", exact: true }).click(); await settle(page); assert.notEqual(await pixels(), held);
      await page.getByRole("button", { name: "收起门头", exact: true }).click(); await settle(page);
      const folded = await pixels(); await settle(page); assert.equal(await pixels(), folded);
      await page.emulateMedia({ reducedMotion: "reduce" }); await expand(page);
      const reduced = await pixels(); await settle(page); assert.equal(await pixels(), reduced);
      await page.setViewportSize({ width: 390, height: 844 }); await settle(page);
      await hole.scrollIntoViewIfNeeded();
      const box = await hole.boundingBox(); assert.ok(box && box.x >= 0 && box.x + box.width <= 390);
      assert.doesNotMatch(await hole.getAttribute("aria-label") ?? "", /队列|任务/);
      await hole.dispatchEvent("pointerenter", { pointerType: "touch", buttons: 0 }); await page.waitForTimeout(300);
      assert.equal(await page.locator(".attention-popover").count(), 0, "touch does not open a hover preview");
      await hole.hover();
      await page.locator(".galaxy-annotation.is-visible").getByText("AppServerX", { exact: true }).waitFor();
      assert.equal(await page.locator(".galaxy-annotation-label").evaluate(node => {
        const label = node.getBoundingClientRect(), scene = node.closest(".galaxy-space")!.getBoundingClientRect();
        return label.left >= scene.left && label.right <= scene.right && label.top >= scene.top && label.bottom <= scene.bottom;
      }), true);
      assert.equal(await hole.getAttribute("title"), null);
      await page.screenshot({ path: ".artifacts/galaxy-black-hole/hover-mobile.png" });
      await page.context().route("https://api.appserverx.com/**", route => route.fulfill({ body: "API destination" }));
      const opened = page.context().waitForEvent("page"); await hole.click();
      const destination = await opened; await destination.waitForLoadState(); assert.equal(destination.url(), "https://api.appserverx.com/"); await destination.close();
      assert.equal(await page.locator(".attention-popover").count(), 0);
      await page.locator(".attention-trigger").click();
      const popup = page.getByRole("dialog", { name: "注意队列", exact: true }); await popup.waitFor();
      await popup.getByText("当前范围暂无需要处理的事项", { exact: true }).waitFor();
      const bounds = await popup.boundingBox(); assert.ok(bounds && bounds.x >= 11 && bounds.x + bounds.width <= 379 && bounds.y >= 0 && bounds.y + bounds.height <= 844);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      await page.screenshot({ path: ".artifacts/galaxy-black-hole/queue-mobile.png" });
      assert.deepEqual(await hole.locator(".galaxy-black-hole-core").evaluate((canvas: HTMLCanvasElement) => [canvas.width, canvas.height]), [320, 224]);
      assert.deepEqual(f.errors, []);
    } finally { await f.close(); }
  });

  it("shares a bounded attention queue between the toolbar and planets without shifting tasks or advancing them", async () => {
    const f = await fixture({ attention: true });
    try {
      const { page, service } = f;
      const before = await service.board(), home = before.candidates.find(task => task.title.startsWith("Neewer Home"))!;
      const trigger = page.locator(".attention-trigger"), popup = page.getByRole("dialog", { name: "注意队列", exact: true });
      assert.equal(await trigger.locator("small").innerText(), "2", "mixed platforms count once; signature remains in its own inbox");
      const bounds = await page.locator(".task-card-grid").boundingBox();
      await trigger.click(); await popup.waitFor();
      assert.deepEqual(await page.locator(".task-card-grid").boundingBox(), bounds);
      await page.waitForFunction(() => document.querySelectorAll(".attention-task").length === 2);
      assert.equal(await popup.locator(".attention-task").count(), 2);
      await page.waitForFunction(() => document.querySelectorAll(".attention-platform").length === 4);
      assert.equal(await popup.locator(".attention-platform").count(), 4);
      await mkdir(".artifacts/galaxy-attention", { recursive: true });
      await page.screenshot({ path: ".artifacts/galaxy-attention/queue-desktop.png" });
      const filteredResponse = page.waitForResponse(response => new URL(response.url()).pathname === "/api/v1/management/board" && new URL(response.url()).searchParams.get("attention") === "ready" && response.status() === 200);
      await popup.getByRole("button", { name: /^待推进/ }).click();
      await filteredResponse;
      await page.waitForFunction(() => document.querySelector(".attention-list")?.getAttribute("aria-busy") === "false" && document.querySelectorAll(".attention-platform").length === 2);
      assert.equal(await popup.locator(".attention-platform").count(), 2);
      await page.keyboard.press("Escape");
      assert.equal(await popup.count(), 0);
      assert.ok(await trigger.evaluate(element => element === document.activeElement));
      await page.getByRole("button", { name: "展开平台筛选", exact: true }).click();
      await page.locator('[data-platform-filter="android"]').click();
      await trigger.click();
      await page.waitForFunction(() => document.querySelectorAll(".attention-platform").length === 1);
      assert.equal(await popup.locator(".attention-platform").count(), 1);
      assert.match(await popup.locator(".attention-platform").innerText(), /已暂停/);
      await popup.locator(".attention-platform").click();
      await page.locator('[data-detail-platform-context="home-android"]').waitFor();
      assert.match(await page.locator("#evidence-title").innerText(), /Neewer Home/);
      await page.getByRole("button", { name: "关闭任务详情", exact: true }).click();
      await page.locator('[data-platform-filter="all"]').click();
      await expand(page);
      const badge = page.locator(`[data-attention-node="project:${home.projectId}"]`);
      assert.equal(await badge.innerText(), "1");
      assert.match(await badge.getAttribute("aria-label") ?? "", /待修复.*已暂停.*待推进/);
      await badge.click();
      await page.waitForFunction(() => document.querySelectorAll(".attention-task").length === 1);
      assert.equal(await popup.locator(".attention-task").count(), 1);
      await page.waitForFunction(() => document.querySelectorAll(".attention-platform").length === 3);
      assert.equal(await popup.locator(".attention-platform").count(), 3, "project badge ignores the toolbar's platform restriction");
      assert.equal(await page.locator(".task-card").count(), 3, "opening an alert does not change workspace selection");
      await page.screenshot({ path: ".artifacts/galaxy-attention/galaxy-desktop.png" });
      await page.keyboard.press("Escape");
      assert.ok(await badge.evaluate(element => element === document.activeElement));
      await page.getByRole("button", { name: "收起门头", exact: true }).click();
      await page.setViewportSize({ width: 390, height: 844 }); await settle(page);
      await trigger.click(); await popup.waitFor();
      const mobile = await popup.boundingBox();
      assert.ok(mobile && mobile.x >= 11 && mobile.x + mobile.width <= 379 && mobile.y >= 0 && mobile.y + mobile.height <= 844);
      assert.equal(await popup.evaluate(node => node.scrollWidth <= node.clientWidth), true);
      assert.equal(await popup.locator(".attention-signal").evaluateAll(nodes => nodes.flatMap(node => node.getAnimations({ subtree: true })).length), 0, "reduced motion keeps static semantic icons");
      await page.screenshot({ path: ".artifacts/galaxy-attention/queue-mobile.png" });
      assert.deepEqual((await service.board()).candidates, before.candidates, "read-only navigation never mutates workflow");
      assert.deepEqual(f.errors, []);
    } finally { await f.close(); }
  });

  it("keeps paused tasks orbiting, holds the scene while reading and resumes after closing the queue", async () => {
    const f = await fixture({ attention: true, motion: true });
    try {
      const { page, service, repository } = f;
      const board = await service.board(), home = board.candidates.find(task => task.title.startsWith("Neewer Home"))!;
      await expand(page); await page.mouse.move(0, 0);
      const planet = page.locator(`[data-node="project:${home.projectId}"]`);
      const position = () => planet.evaluate(node => (node as HTMLElement).style.transform);
      const first = await position(); await settle(page);
      assert.notEqual(await position(), first, "a paused business platform does not pause its planet");
      const badge = page.locator(`[data-attention-node="project:${home.projectId}"]`), hit = await badge.boundingBox();
      assert.ok(hit);
      await page.mouse.move(hit.x + hit.width / 2, hit.y + hit.height / 2); await settle(page);
      await badge.click();
      const popup = page.getByRole("dialog", { name: "注意队列", exact: true });
      await popup.waitFor(); await page.mouse.move(0, 0); await settle(page);
      assert.ok(await popup.locator(".attention-platform .attention-signal").evaluateAll(nodes => nodes.every(node => node.getAnimations({ subtree: true }).length > 0)), "each kind has its own animated symbol");
      const held = await position(); await settle(page); assert.equal(await position(), held);
      await popup.getByRole("button", { name: "关闭注意队列" }).click();
      await page.locator(".task-hero-toggle").focus(); await page.mouse.move(0, 0); await settle(page);
      assert.notEqual(await position(), held);
      for (const progress of Object.values(home.targetProgress!)) { progress.progressStatus = "in-progress"; progress.blockers = []; }
      await repository.saveCandidate(home);
      await page.locator("#refresh").click();
      await page.waitForFunction(id => document.querySelector(`[data-node="project:${id}"]`)?.getAttribute("data-ready") === "0", home.projectId);
      assert.equal(await page.locator(`[data-attention-node="project:${home.projectId}"]`).isVisible(), false);
      assert.equal(await page.locator(".attention-trigger small").innerText(), "1");
      assert.deepEqual(f.errors, []);
    } finally { await f.close(); }
  });

  it("paginates long queues, keeps their width stable and clamps the page after live removals", async () => {
    const f = await fixture({ attention: true });
    try {
      const { page, service, repository } = f;
      const task = (await service.board()).candidates.find(task => task.title.startsWith("Neewer Home"))!;
      const clones = Array.from({ length: 8 }, (_, index) => ({ ...structuredClone(task), id: `attention-${index}`, title: `较长的任务名称 ${index} · ${"跨平台回归".repeat(10)}` }));
      for (const clone of clones) {
        clone.targetProgress!["home-android"]!.blockers = ["这是暂停原因，需要完整保留且在窄屏自动换行。".repeat(20)];
        await repository.saveCandidate(clone);
      }
      await page.locator("#refresh").click();
      await page.waitForFunction(() => document.querySelector(".attention-trigger small")?.textContent === "10");
      await page.locator(".attention-trigger").click();
      const popup = page.getByRole("dialog", { name: "注意队列", exact: true });
      await page.waitForFunction(() => document.querySelectorAll(".attention-task").length === 6);
      assert.equal(await popup.locator(".attention-task").count(), 6);
      const first = await popup.boundingBox(); assert.ok(first && first.height <= 520);
      assert.equal(await popup.locator(".attention-list").evaluate(node => node.scrollHeight > node.clientHeight && node.scrollWidth <= node.clientWidth), true);
      await popup.getByRole("button", { name: "下一页事项" }).click();
      await page.waitForFunction(() => document.querySelectorAll(".attention-task").length === 4);
      assert.equal(await popup.locator(".attention-task").count(), 4);
      assert.equal((await popup.boundingBox())?.width, first.width);
      for (const clone of clones) await repository.deleteCandidate(clone.id);
      // Refresh through the normal board load without a pointer/focus leaving the open queue.
      await page.locator("#refresh").evaluate(button => (button as HTMLButtonElement).click());
      await page.waitForFunction(() => document.querySelector(".attention-trigger small")?.textContent === "2");
      await page.waitForFunction(() => document.querySelectorAll(".attention-task").length === 2);
      assert.equal(await popup.locator(".attention-task").count(), 2);
      assert.match(await popup.locator(".attention-footer").innerText(), /1 \/ 1/);
      assert.equal(await popup.getByRole("button", { name: "上一页事项" }).isDisabled(), true);
      assert.deepEqual(f.errors, []);
    } finally { await f.close(); }
  });

  it("loads only on expansion and shares real project/business filters with the task list", async () => {
    const f = await fixture();
    try {
      const { page, service } = f;
      assert.equal(await page.locator(".task-hero-toggle").getAttribute("aria-expanded"), "false");
      assert.equal(f.requests.some(url => /\/assets\/galaxy-/.test(url)), false);
      await expand(page);
      assert.equal(await page.locator(".galaxy-system").count(), 3);
      assert.equal(await page.locator('[data-system="ai"], [data-system="community"]').count(), 0);
      assert.deepEqual(await page.locator('[data-scene="web"] .galaxy-planet').evaluateAll(nodes => nodes.map(node => node.getAttribute("aria-label")?.split("，")[0])), ["进入加班清单页面", "查看 ERP Q7 任务", "查看 ERP Q8 任务", "查看 ERP Q9 任务", "查看 智能客服 任务"]);
      assert.equal(await page.locator(".galaxy-planet").count(), 20, "configured projects plus the three registered modules");
      const home = (await service.board()).projects.find(project => project.name === "Neewer Home")!;
      const node = page.locator(`[data-node="project:${home.id}"]`);
      await node.click();
      assert.equal(await node.getAttribute("aria-pressed"), "true");
      await page.waitForFunction(() => document.querySelectorAll(".task-card").length === 1);
      assert.equal(await page.locator(".task-card").count(), 1);
      await page.locator('[data-system="web"]').click();
      await page.locator('#execution[aria-busy="false"]').waitFor();
      assert.match(await page.locator(".task-card").innerText(), /Q7/);
      assert.equal(await page.locator('[data-platform-filter="all"]').getAttribute("aria-pressed"), "true");
      const positions = await page.locator(".galaxy-system").evaluateAll(nodes => nodes.map(node => (node as HTMLElement).style.transform));
      await page.locator("#refresh").click();
      assert.deepEqual(await page.locator(".galaxy-system").evaluateAll(nodes => nodes.map(node => (node as HTMLElement).style.transform)), positions);
      assert.equal(await page.locator('[data-system="web"]').getAttribute("aria-pressed"), "true");
      assert.equal(f.requests.some(url => url.includes("app-logos")), false);
      assert.deepEqual(f.errors, []);
    } finally { await f.close(); }
  });

  it("applies saved geometry and ring edits to the live scene without replacing project nodes", async () => {
    const f = await fixture();
    try {
      const { page, service, logos } = f;
      await expand(page); await page.waitForFunction(urls => urls.every(url => window.galaxyDraws[url]), logos);
      const original = (await service.board()).projects[0]!;
      const node = page.locator(`[data-node="project:${original.id}"]`), canvas = page.locator('[data-scene="app"] canvas').first();
      await node.evaluate(element => { (element as HTMLElement).dataset.instance = "retained"; });
      const position = await node.evaluate(element => (element as HTMLElement).style.transform);
      let saved = await service.updateProject(original.id, { expectedUpdatedAt: original.updatedAt, planet: { ...original.planet!, size: 26, orbitRadius: 1.7, ring: { key: "ignored", style: "double", tilt: .3, flatten: .6, color: [200, 210, 240], seed: 27 } } });
      await page.locator("#refresh").click(); await settle(page);
      assert.equal(await node.getAttribute("data-instance"), "retained");
      assert.notEqual(await node.evaluate(element => (element as HTMLElement).style.transform), position);
      const before = await canvas.evaluate((element: HTMLCanvasElement) => element.toDataURL());
      saved = await service.updateProject(original.id, { expectedUpdatedAt: saved.updatedAt, planet: { ...saved.planet!, ring: { ...saved.planet!.ring!, style: "rubble", color: [240, 140, 70] } } });
      await page.locator("#refresh").click(); await settle(page);
      assert.notEqual(await canvas.evaluate((element: HTMLCanvasElement) => element.toDataURL()), before, "same ring key must repaint changed material");
      assert.equal(await node.getAttribute("data-instance"), "retained");
      await page.reload({ waitUntil: "networkidle" }); await expand(page);
      assert.deepEqual((await service.board()).projects[0]!.planet, saved.planet);
      assert.equal(await page.locator('[data-node="module:plants"]').count(), 1);
      assert.equal(await page.locator('[data-node="module:assets"]').count(), 1);
      assert.deepEqual(f.errors, []);
    } finally { await f.close(); }
  });

  it("renders complete database images and updates replacement/removal/reload without moving planets", async () => {
    const f = await fixture();
    try {
      const { page, service, logos } = f;
      await expand(page);
      await page.waitForFunction(urls => urls.every(url => window.galaxyDraws[url]), logos);
      const draws = await page.evaluate(urls => urls.map(url => window.galaxyDraws[url]!), logos);
      for (const { source, args } of draws) {
        assert.equal(args.length, 4, "use the full source rectangle");
        assert.ok(Math.abs(args[2]! / args[3]! - source[0]! / source[1]!) < .001, "retain uploaded aspect ratio");
      }
      const project = (await service.board()).projects[0]!, node = page.locator(`[data-node="project:${project.id}"]`);
      await node.evaluate(element => { (element as HTMLElement).dataset.instance = "retained"; });
      const position = await node.evaluate(element => (element as HTMLElement).style.transform);
      const replacement = (await images(page, "B"))[0]!;
      await service.updateProject(project.id, { logoDataUrl: replacement });
      await page.locator("#refresh").click();
      await page.waitForFunction(url => Boolean(window.galaxyDraws[url]), replacement);
      assert.equal(await node.getAttribute("data-instance"), "retained");
      assert.equal(await node.evaluate(element => (element as HTMLElement).style.transform), position);
      await page.reload({ waitUntil: "networkidle" }); await expand(page);
      await page.waitForFunction(url => Boolean(window.galaxyDraws[url]), replacement);
      const removed = await service.updateProject(project.id, { logoDataUrl: null });
      assert.notEqual(removed.logoDataUrl, replacement);
      await page.evaluate(() => { window.galaxyDraws = {}; });
      await page.locator("#refresh").click(); await settle(page);
      assert.equal(await page.evaluate(url => Boolean(window.galaxyDraws[url]), replacement), false, "deleted data cannot reappear from bundled resources");
      await page.reload({ waitUntil: "networkidle" }); await expand(page);
      assert.equal(await page.evaluate(url => Boolean(window.galaxyDraws[url]), replacement), false);
      assert.equal(await page.locator(".galaxy-planet").count(), 19);
      assert.deepEqual(f.errors, []);
    } finally { await f.close(); }
  });

  it("fits the full row and mobile widths with aligned controls, stable folding and host-owned sizing", async () => {
    const f = await fixture();
    try {
      const { page } = f;
      await mkdir(".artifacts/galaxy-integration", { recursive: true });
      for (const width of [1440, 768, 390, 320]) {
        await page.setViewportSize({ width, height: 1000 }); await page.evaluate(() => scrollTo(0, 0));
        const foldButton = await page.locator(".task-hero-toggle").boundingBox();
        await expand(page);
        await page.locator(".galaxy-background").evaluate(element => (element as HTMLImageElement).decode());
        assert.equal(await page.locator(".galaxy-scene").getAttribute("data-background-state"), "ready");
        const scene = (await page.locator(".galaxy-scene").boundingBox())!, host = (await page.locator(".task-header-content").boundingBox())!;
        assert.ok(Math.abs(scene.width - host.width) <= 2, "scene occupies the complete row");
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
        const controls = await page.locator(".task-hero-toolbar button").evaluateAll(buttons => buttons.map(button => button.getBoundingClientRect().toJSON()));
        assert.equal(controls.length, 4);
        assert.ok(controls.every(box => box.width === 28 && box.height === 28 && box.y === controls[0]!.y));
        assert.deepEqual(await page.locator(".task-hero-toggle").boundingBox(), foldButton);
        await page.screenshot({ path: `.artifacts/galaxy-integration/main-${width}.png`, fullPage: true });
        await page.locator(".galaxy-space").evaluate(element => { (element as HTMLElement).dataset.instance = "retained"; });
        await page.locator(".task-hero-size").click(); await settle(page);
        const enlarged = (await page.locator(".task-header-content").boundingBox())!, inner = (await page.locator(".galaxy-scene").boundingBox())!;
        assert.deepEqual(enlarged, { x: 0, y: 0, width, height: 1000 }, "full screen escapes the content column in both directions");
        assert.deepEqual(inner, enlarged, "the renderer fills the complete fullscreen host");
        assert.equal(await page.locator(".task-hero").evaluate(node => node.matches(":popover-open")), true);
        assert.equal(await page.locator(".task-hero").evaluate(node => node.contains(document.elementFromPoint(innerWidth - 1, innerHeight / 2))), true, "the scrollbar gutter does not leave an uncovered strip");
        assert.equal(await page.evaluate(() => document.documentElement.style.overflow), "hidden");
        await page.screenshot({ path: `.artifacts/galaxy-integration/fullscreen-${width}.png` });
        await page.keyboard.press("Escape"); await settle(page);
        assert.equal(await page.locator(".galaxy-space").getAttribute("data-instance"), "retained");
        assert.equal((await page.locator(".task-header-content").boundingBox())!.height, host.height);
        assert.equal(await page.evaluate(() => document.documentElement.style.overflow), "");
        assert.deepEqual(await page.evaluate(() => [document.documentElement.style.scrollbarGutter, document.documentElement.style.paddingRight]), ["", ""]);
        assert.equal(await page.locator(".task-hero-size").evaluate(node => node === document.activeElement), true);
        await page.getByRole("button", { name: "收起门头", exact: true }).click();
        assert.equal((await page.locator(".task-hero").boundingBox())!.height, 44);
      }
      assert.deepEqual(f.errors, []);
    } finally { await f.close(); }
  });

  it("fits short and landscape viewports without bottom overflow or clipping the controls", async () => {
    const f = await fixture();
    try {
      const { page } = f;
      await expand(page);
      await page.getByRole("button", { name: "全屏查看星图", exact: true }).click();
      await mkdir(".artifacts/galaxy-integration", { recursive: true });
      for (const [width, height] of [[1440, 500], [844, 390], [390, 640], [320, 320]] as const) {
        await page.setViewportSize({ width, height }); await settle(page);
        for (const selector of [".task-hero", ".task-header-content", ".galaxy-scene", ".galaxy-space"]) {
          assert.deepEqual(await page.locator(selector).boundingBox(), { x: 0, y: 0, width, height }, selector);
        }
        assert.equal(await page.locator(".task-hero").evaluate(node => node.scrollHeight === node.clientHeight), true, "the fullscreen host has no extra scrollable height");
        for (const selector of [".task-hero-toolbar", ".galaxy-credit"]) {
          const rect = (await page.locator(selector).boundingBox())!;
          assert.ok(rect.y >= 0 && rect.y + rect.height <= height, `${selector} remains within the viewport`);
        }
        assert.equal(await page.locator(".task-hero").evaluate(node => node.contains(document.elementFromPoint(innerWidth - 1, innerHeight - 1))), true, "the bottom-right corner is covered");
        await page.screenshot({ path: `.artifacts/galaxy-integration/fullscreen-${width}x${height}.png` });
      }
      await page.keyboard.press("Escape");
      assert.equal(await page.locator(".task-hero").getAttribute("data-enlarged"), "false");
      assert.equal(await page.evaluate(() => document.documentElement.style.overflow), "");
      assert.deepEqual(f.errors, []);
    } finally { await f.close(); }
  });

  it("keeps fullscreen transitions, nested surfaces and navigation independent of the page layout", async () => {
    const f = await fixture({ motion: true, attention: true });
    try {
      const { page } = f;
      await expand(page);
      await page.getByRole("button", { name: "暂停动态", exact: true }).click();
      await page.evaluate(() => scrollTo(0, 48));
      const initialScroll = await page.evaluate(() => scrollY);
      const frame = await page.locator(".task-hero-frame").boundingBox();
      await page.locator(".galaxy-space").evaluate(node => { (node as HTMLElement).dataset.instance = "same-camera"; });
      // A transformed, clipping ancestor must not contain the fullscreen surface.
      await page.locator(".galaxy-header").evaluate(node => { (node as HTMLElement).style.cssText = "transform: translateZ(0); overflow: hidden; contain: paint"; });
      await page.getByRole("button", { name: "全屏查看星图", exact: true }).click();
      await settle(page);
      assert.deepEqual(await page.locator(".task-hero").boundingBox(), { x: 0, y: 0, width: 1440, height: 1000 });
      assert.deepEqual(await page.locator(".task-hero-frame").boundingBox(), frame, "the original row is reserved");
      assert.equal(await page.getByRole("button", { name: "开启动效", exact: true }).count(), 1);
      const lastControl = page.locator(".task-hero button:visible").last();
      await lastControl.focus();
      await page.keyboard.press("Tab");
      assert.equal(await page.getByRole("button", { name: "开启动效", exact: true }).evaluate(node => node === document.activeElement), true, "Tab wraps inside the fullscreen surface");
      await page.keyboard.press("Shift+Tab");
      assert.equal(await lastControl.evaluate(node => node === document.activeElement), true);
      await page.mouse.wheel(0, 300);
      assert.equal(await page.evaluate(() => scrollY), initialScroll, "background scrolling is locked");
      const attention = page.locator('.galaxy-attention[data-kind="blocked"]').first();
      await attention.click();
      const queue = page.getByRole("dialog", { name: "注意队列", exact: true });
      await queue.waitFor();
      await page.keyboard.press("Escape");
      await queue.waitFor({ state: "hidden" });
      assert.equal(await page.locator(".task-hero").getAttribute("data-enlarged"), "true", "first Escape only dismisses the nested popover");
      await attention.click();
      await queue.getByRole("button", { name: /^打开 .*待修复/ }).first().click();
      await page.locator("#evidence-modal").waitFor();
      assert.equal(await page.locator(".task-hero").getAttribute("data-enlarged"), "false", "task detail is not hidden behind fullscreen");
      assert.equal(await page.evaluate(() => document.documentElement.style.overflow), "hidden", "the task dialog retains its own scroll lock");
      await page.locator("#close-evidence").click();
      assert.equal(await page.evaluate(() => document.documentElement.style.overflow), "");
      await page.getByRole("button", { name: "全屏查看星图", exact: true }).click();
      await page.keyboard.press("Escape");
      await settle(page);
      assert.equal(await page.locator(".task-hero").getAttribute("data-enlarged"), "false", "Escape during the entrance animation closes cleanly");
      assert.equal(await page.evaluate(() => scrollY), initialScroll);
      await page.getByRole("button", { name: "全屏查看星图", exact: true }).click();
      await page.setViewportSize({ width: 900, height: 700 }); await settle(page);
      assert.deepEqual(await page.locator(".task-hero").boundingBox(), { x: 0, y: 0, width: 900, height: 700 });
      await page.getByRole("button", { name: "退出全屏", exact: true }).click(); await settle(page);
      await page.getByRole("button", { name: "全屏查看星图", exact: true }).click(); await settle(page);
      await page.evaluate(() => { location.hash = "#settings"; });
      await page.locator('.platform-sidebar a[href="#settings"][aria-current="page"]').waitFor();
      assert.equal(await page.locator(".task-hero").getAttribute("data-enlarged"), "false");
      assert.equal(await page.evaluate(() => document.documentElement.style.overflow), "");
      await page.evaluate(() => { location.hash = "#tasks"; });
      await page.getByRole("button", { name: "展开门头", exact: true }).waitFor();
      await expand(page);
      assert.equal(await page.locator(".galaxy-space").getAttribute("data-instance"), "same-camera");
      await page.getByRole("button", { name: "全屏查看星图", exact: true }).click(); await settle(page);
      await page.getByRole("button", { name: "开启动效", exact: true }).click();
      const frames = await page.evaluate(() => window.galaxyFrames); await settle(page);
      assert.ok(await page.evaluate(value => window.galaxyFrames > value, frames), "fullscreen continues rendering after resize and navigation");
      await page.getByRole("button", { name: "收起门头", exact: true }).click(); await settle(page);
      assert.equal(await page.locator(".task-hero").getAttribute("data-enlarged"), "false");
      assert.equal(await page.evaluate(() => document.documentElement.style.overflow), "");
      assert.deepEqual(f.errors, []);
    } finally { await f.close(); }
  });

  it("pauses rendering when folded and preserves the instance and manual pause across navigation", async () => {
    const f = await fixture({ motion: true });
    try {
      const { page } = f; await expand(page); await page.mouse.move(0, 0);
      const running = await page.evaluate(() => window.galaxyFrames); await settle(page);
      assert.ok(await page.evaluate(value => window.galaxyFrames > value, running));
      await page.getByRole("button", { name: "暂停动态", exact: true }).click(); await settle(page);
      const paused = await page.evaluate(() => window.galaxyFrames); await settle(page);
      assert.equal(await page.evaluate(() => window.galaxyFrames), paused);
      await page.locator(".galaxy-space").evaluate(element => { (element as HTMLElement).dataset.instance = "retained"; });
      await page.getByRole("button", { name: "收起门头", exact: true }).click(); await settle(page);
      const folded = await page.evaluate(() => window.galaxyFrames); await settle(page);
      assert.equal(await page.evaluate(() => window.galaxyFrames), folded);
      await page.locator('.platform-sidebar a[href="#settings"]').click();
      await page.locator('.platform-sidebar a[href="#tasks"]').click();
      await expand(page);
      assert.equal(await page.locator(".galaxy-space").getAttribute("data-instance"), "retained");
      assert.equal(await page.locator(".task-header-loading").count(), 0, "reopening the retained scene does not replay loading");
      assert.equal(await page.getByRole("button", { name: "开启动效", exact: true }).count(), 1);
      assert.deepEqual(f.errors, []);
    } finally { await f.close(); }
  });

  it("runs a single distant layer with the real scene clock and freezes it during inspection, pause and folding", async () => {
    const f = await fixture({ motion: true, prepare: async page => {
      await page.addInitScript(() => {
        sessionStorage.setItem("galaxy:event-seed", "56");
        const nativeFrame = window.requestAnimationFrame.bind(window), nativeCancel = window.cancelAnimationFrame.bind(window);
        const pending = new Map<number, { callback: FrameRequestCallback; native: number }>();
        let serial = 0, manual = false, time = 0;
        window.requestAnimationFrame = callback => {
          const id = ++serial;
          const native = nativeFrame(stamp => { if (manual || !pending.has(id)) return; pending.delete(id); time = stamp; callback(stamp); });
          pending.set(id, { callback, native }); return id;
        };
        window.cancelAnimationFrame = id => { const item = pending.get(id); if (item) nativeCancel(item.native); pending.delete(id); };
        window.galaxyAdvance = frames => {
          manual = true;
          for (let i = 0; i < frames; i++) {
            time += 100;
            const batch = [...pending.entries()];
            for (const [id, item] of batch) { nativeCancel(item.native); pending.delete(id); item.callback(time); }
          }
          return pending.size;
        };
      });
    } });
    try {
      const { page } = f; await expand(page); await page.mouse.move(0, 0);
      const layer = page.locator(".galaxy-distant-events");
      assert.equal(await layer.count(), 1);
      const hasPixels = () => layer.evaluate(node => {
        const canvas = node as HTMLCanvasElement, pixels = canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height).data;
        return pixels.some((value, index) => index % 4 === 3 && value > 0);
      });
      for (let i = 0; i < 16 && !await hasPixels(); i++) await page.evaluate(() => window.galaxyAdvance(50));
      assert.ok(await hasPixels(), "a visitor is drawn by the formal engine without a separate timer");
      await layer.evaluate(node => { (node as HTMLElement).dataset.instance = "original"; });
      const pixels = async () => createHash("sha256").update(await layer.evaluate(node => (node as HTMLCanvasElement).toDataURL())).digest("hex");
      // Prime the canvas readback backend before comparing frozen pixels.
      await pixels(); const first = await pixels();
      await page.evaluate(() => window.galaxyAdvance(5));
      assert.notEqual(await pixels(), first);
      await page.getByRole("button", { name: "暂停动态", exact: true }).click();
      await page.evaluate(() => window.galaxyAdvance(2));
      const paused = await pixels();
      await page.evaluate(() => window.galaxyAdvance(200));
      assert.equal(await pixels(), paused);
      await page.getByRole("button", { name: "收起门头", exact: true }).click();
      await settle(page); await page.evaluate(() => window.galaxyAdvance(200));
      assert.equal(await pixels(), paused);
      await expand(page); await page.evaluate(() => window.galaxyAdvance(2));
      assert.equal(await layer.getAttribute("data-instance"), "original");
      assert.equal(await pixels(), paused);
      await page.getByRole("button", { name: "开启动效", exact: true }).click();
      await page.keyboard.press("Tab");
      await page.locator('[data-system="app"]').focus();
      assert.ok(await page.locator('[data-system="app"]').evaluate(node => node.matches(":focus-visible")));
      await page.evaluate(() => window.galaxyAdvance(2));
      const inspected = await pixels(); await page.evaluate(() => window.galaxyAdvance(80));
      assert.equal(await pixels(), inspected, "inspecting one star freezes distant visitors");
      await page.locator(".task-hero-toggle").focus(); await page.mouse.move(0, 0);
      await page.evaluate(() => window.galaxyAdvance(5));
      assert.notEqual(await pixels(), inspected);
      await page.emulateMedia({ reducedMotion: "reduce" }); await settle(page);
      await page.evaluate(() => window.galaxyAdvance(2));
      assert.equal(await hasPixels(), false);
      assert.equal(await page.locator(".task-card").count(), 3);
      assert.deepEqual(f.errors, []);
    } finally { await f.close(); }
  });

  it("renders a deep-sky supernova and retains its nebula across pause and folding without shifting tasks", async () => {
    const f = await fixture({ motion: true, prepare: async page => {
      await installGalaxyClock(page);
      await page.addInitScript(() => {
        const draw = CanvasRenderingContext2D.prototype.drawImage;
        CanvasRenderingContext2D.prototype.drawImage = function (this: CanvasRenderingContext2D, image: CanvasImageSource, ...args: number[]) {
          if (this.canvas.classList.contains("galaxy-distant-events") && image instanceof HTMLCanvasElement && image.width === 96 && image.height === 96) {
            window.galaxyDraws.supernovaPrelude = { source: [image.width, image.height], args };
          }
          if (this.canvas.classList.contains("galaxy-distant-events") && image instanceof HTMLCanvasElement && image.width === 320 && image.height === 320) {
            window.galaxyDraws.supernova = { source: [image.width, image.height], args };
          }
          Reflect.apply(draw, this, [image, ...args]);
        } as typeof draw;
      });
    } });
    try {
      const { page } = f; await expand(page); await page.mouse.move(0, 0);
      const task = page.locator(".task-card").first(), before = await task.boundingBox();
      for (let i = 0; i < 600 && !await page.evaluate(() => Boolean(window.galaxyDraws.supernovaPrelude)); i++) await page.evaluate(() => window.galaxyAdvance(10));
      assert.ok(await page.evaluate(() => Boolean(window.galaxyDraws.supernovaPrelude)), "a visible stellar surface precedes the explosion in the formal scene");
      await page.evaluate(() => window.galaxyAdvance(45));
      const precursorDiameter = await page.evaluate(() => window.galaxyDraws.supernovaPrelude!.args[2]!);
      assert.ok(precursorDiameter >= 4 && precursorDiameter <= 11, "the precursor remains visible as a distant point, smaller than foreground stars");
      await mkdir(".artifacts/galaxy-supernova", { recursive: true });
      await page.locator(".galaxy-scene").screenshot({ path: ".artifacts/galaxy-supernova/prelude-production.png" });
      assert.deepEqual(await task.boundingBox(), before);
      for (let i = 0; i < 120 && !await page.evaluate(() => Boolean(window.galaxyDraws.supernova)); i++) await page.evaluate(() => window.galaxyAdvance(50));
      assert.ok(await page.evaluate(() => Boolean(window.galaxyDraws.supernova)), "the formal director eventually draws the supernova gas layers");
      const nova = page.locator(".galaxy-supernova-link").first();
      assert.equal(await nova.getAttribute("href"), "https://www.appserverx.com/");
      assert.equal(await nova.getAttribute("title"), null, "supernovae have no native name tooltip");
      await nova.hover(); await page.evaluate(() => window.galaxyAdvance(2));
      assert.equal(await page.locator(".galaxy-annotation.is-visible .galaxy-annotation-title").textContent(), "ProxyMind");
      await nova.focus(); await page.mouse.move(0, 0); await page.evaluate(() => window.galaxyAdvance(2));
      assert.equal(await page.locator(".galaxy-annotation.is-visible .galaxy-annotation-title").textContent(), "ProxyMind");
      assert.equal(await nova.getAttribute("aria-label"), "ProxyMind，在新标签页打开");
      const label = await page.locator(".galaxy-annotation-label").boundingBox();
      await page.evaluate(() => window.galaxyAdvance(30));
      assert.deepEqual(await page.locator(".galaxy-annotation-label").boundingBox(), label, "inspection keeps the label attached to the held supernova");
      await page.locator(".galaxy-scene").screenshot({ path: ".artifacts/galaxy-supernova/hover-production.png" });
      const originalNova = await nova.elementHandle(), applicationSettings = await f.repository.getApplicationSettings();
      await f.service.saveApplicationSettings({ kind: "supernova", revision: applicationSettings.revision, name: "星云工具", url: applicationSettings.supernovaUrl });
      const refreshed = page.waitForResponse(response => new URL(response.url()).pathname === "/api/v1/management/board");
      await page.locator("#refresh").click();
      assert.equal((await (await refreshed).json()).applicationSettings.supernovaName, "星云工具");
      await page.waitForFunction(() => document.querySelector(".galaxy-supernova-link")?.getAttribute("aria-label") === "星云工具，在新标签页打开", undefined, { polling: 50 });
      await nova.focus(); await page.evaluate(() => window.galaxyAdvance(2));
      assert.equal(await page.locator(".galaxy-annotation.is-visible .galaxy-annotation-title").textContent(), "星云工具");
      assert.equal(await originalNova!.evaluate(node => node.isConnected), true, "renaming updates the existing explosion without rebuilding it");
      await page.context().route("https://www.appserverx.com/**", route => route.fulfill({ body: "Supernova destination" }));
      const opened = page.context().waitForEvent("page"); await nova.focus(); await nova.press("Enter");
      const destination = await opened; await destination.waitForLoadState(); assert.equal(destination.url(), "https://www.appserverx.com/"); await destination.close();
      await page.locator(".task-hero-toggle").focus();
      await page.evaluate(() => window.galaxyAdvance(300));
      await mkdir(".artifacts/galaxy-supernova", { recursive: true });
      await page.locator(".galaxy-scene").screenshot({ path: ".artifacts/galaxy-supernova/production.png" });
      assert.deepEqual(await task.boundingBox(), before);
      const layer = page.locator(".galaxy-distant-events");
      const pixels = async () => createHash("sha256").update(await layer.evaluate(node => (node as HTMLCanvasElement).toDataURL())).digest("hex");
      await page.getByRole("button", { name: "暂停动态", exact: true }).click(); await page.evaluate(() => window.galaxyAdvance(2));
      await pixels(); const paused = await pixels();
      await page.evaluate(() => window.galaxyAdvance(1000)); assert.equal(await pixels(), paused);
      await page.getByRole("button", { name: "收起门头", exact: true }).click(); await settle(page);
      await page.evaluate(() => window.galaxyAdvance(1000)); await expand(page); await page.evaluate(() => window.galaxyAdvance(2));
      assert.equal(await pixels(), paused);
      await page.getByRole("button", { name: "开启动效", exact: true }).click(); await page.mouse.move(0, 0);
      await page.evaluate(() => { delete window.galaxyDraws.supernova; window.galaxyAdvance(350); });
      assert.ok(await page.evaluate(() => Boolean(window.galaxyDraws.supernova)), "the nebula remains after the main explosion releases its slot");
      assert.notEqual(await pixels(), paused);
      await page.emulateMedia({ reducedMotion: "reduce" }); await settle(page); await page.evaluate(() => window.galaxyAdvance(2));
      assert.equal(await page.locator(".galaxy-supernova-link").count(), 0, "invisible supernovae leave no clickable area");
      assert.equal(await layer.evaluate(node => {
        const canvas = node as HTMLCanvasElement; return canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height).data.some(value => value !== 0);
      }), false);
      assert.equal(await page.locator(".task-card").count(), 3); assert.deepEqual(f.errors, []);
    } finally { await f.close(); }
  });

  it("contains drawing failures and retries without shifting or rebuilding the task list", async () => {
    const f = await fixture({ motion: true });
    try {
      const { page } = f; await expand(page); await page.mouse.move(0, 0);
      const list = page.locator("#execution");
      await list.evaluate(element => { (element as HTMLElement).dataset.instance = "retained"; });
      const position = await list.boundingBox();
      await page.locator(".galaxy-system canvas").first().evaluate(element => {
        (element as HTMLCanvasElement).getContext("2d")!.clearRect = () => { throw new Error("Injected galaxy drawing failure"); };
      });
      await page.getByRole("button", { name: "重新加载星图", exact: true }).waitFor();
      const scene = await page.locator(".task-header-scene").boundingBox();
      const unavailable = await page.locator(".task-header-unavailable strong").boundingBox();
      assert.ok(scene && unavailable);
      assert.ok(Math.abs((unavailable.x + unavailable.width / 2) - (scene.x + scene.width / 2)) < 2, "the failure message stays centered in the scene slot");
      assert.deepEqual(await list.boundingBox(), position);
      assert.equal(await page.locator(".task-header-tools button").count(), 0);
      await page.getByRole("button", { name: "重新加载星图", exact: true }).click();
      await page.locator(".galaxy-space").waitFor(); await settle(page);
      assert.equal(await list.getAttribute("data-instance"), "retained");
      assert.deepEqual(await list.boundingBox(), position);
      assert.deepEqual(f.errors, []);
    } finally { await f.close(); }
  });

  it("moves the horizon highlight smoothly with horizontal pointer motion", async () => {
    const f = await fixture({ motion: true });
    try {
      const { page } = f; await expand(page);
      const scene = await page.locator(".galaxy-scene").boundingBox();
      assert.ok(scene);
      const y = scene.y + scene.height * .72;
      await page.mouse.move(scene.x + scene.width * .2, y); await page.waitForTimeout(120);
      const left = await page.locator(".galaxy-horizon").evaluate(element => getComputedStyle(element).getPropertyValue("--horizon-glow-left"));
      await page.mouse.move(scene.x + scene.width * .8, y); await page.waitForTimeout(720);
      const right = await page.locator(".galaxy-horizon").evaluate(element => getComputedStyle(element).getPropertyValue("--horizon-glow-left"));
      assert.ok(Number.parseFloat(right) > Number.parseFloat(left) + 20, `the horizon highlight follows the pointer across the scene (${left} -> ${right})`);
      await page.locator(".galaxy-scene").screenshot({ path: ".artifacts/galaxy-horizon/pointer-right.png" });
    } finally { await f.close(); }
  });

  it("keeps tasks usable when the lazy scene download fails", async () => {
    const f = await fixture({ prepare: async page => { await page.route("**/assets/galaxy-*.js", route => route.abort()); } });
    try {
      const { page, service } = f; await expand(page);
      await page.locator(".task-header-unavailable").waitFor();
      const task = (await service.board()).candidates[0]!;
      await page.locator(`[data-task-id="${task.id}"] [data-task-open]`).click();
      await page.locator("#evidence-modal").waitFor();
      await page.locator(".detail-close").click();
      assert.equal(await page.getByText("页面未能正常载入", { exact: true }).count(), 0);
      await page.unroute("**/assets/galaxy-*.js");
      await page.getByRole("button", { name: "重新加载星图", exact: true }).click();
      await page.locator(".galaxy-space").waitFor();
    } finally { await f.close(); }
  });

  it("links both special planets to independent pages and preserves scope on return", async () => {
    const f = await fixture();
    try {
      const { page, service } = f; await page.route("**/api/v1/plants", route => route.fulfill({ json: { today: "2026-12-14", plants: [] } })); await expand(page);
      const project = (await service.board()).projects[0]!;
      await page.locator(`[data-node="project:${project.id}"]`).click();
      await mkdir(".artifacts/galaxy-integration", { recursive: true });
      for (const [id, title] of [["plants", "萤火之森"], ["assets", "资产管理"]] as const) {
        await page.locator(`[data-node="module:${id}"]`).click();
        await page.getByRole("heading", { name: title, exact: true }).waitFor();
        assert.equal(new URL(page.url()).hash, `#${id}`);
        assert.equal(await page.locator(`.platform-sidebar a[href="#${id}"]`).getAttribute("aria-current"), "page");
        if (id === "plants") await page.locator("[data-plant-forest]").waitFor();
        else assert.equal(await page.locator(`[data-module-placeholder="${id}"]`).getByText("功能待开发", { exact: true }).count(), 1);
        await page.screenshot({ path: `.artifacts/galaxy-integration/${id}.png`, fullPage: true });
        const stopped = await page.evaluate(() => window.galaxyFrames); await settle(page);
        assert.equal(await page.evaluate(() => window.galaxyFrames), stopped);
        await page.getByRole("link", { name: "返回任务管理", exact: true }).click();
        assert.equal(await page.locator(".task-hero-toggle").getAttribute("aria-expanded"), "false");
        await expand(page);
        assert.equal(await page.locator(`[data-node="project:${project.id}"]`).getAttribute("aria-pressed"), "true");
      }
      for (const id of ["plants", "assets"] as const) {
        await page.locator(`.platform-sidebar a[href="#${id}"]`).click();
        await page.reload({ waitUntil: "networkidle" });
        await page.locator(id === "plants" ? "[data-plant-forest]" : `[data-module-placeholder="${id}"]`).waitFor();
        assert.equal(await page.locator(".galaxy-space").count(), 0, "deep links do not load the task scene");
      }
      assert.equal(f.requests.some(url => /\/api\/v1\/plants(?:\?|$)/.test(url)), true, "plants reads its business API");
      assert.deepEqual(f.errors, []);
    } finally { await f.close(); }
  });

  it("shows only registered module planets in an empty installation", async () => {
    const f = await fixture({ empty: true });
    try {
      await expand(f.page);
      assert.equal(await f.page.locator(".galaxy-system").count(), 2);
      assert.equal(await f.page.locator(".galaxy-planet").count(), 3);
      assert.equal(await f.page.locator('[data-node^="project:"]').count(), 0);
      assert.equal(await f.page.locator(".task-card").count(), 0);
      assert.deepEqual(f.errors, []);
    } finally { await f.close(); }
  });

  it("crossfades the loader into the first usable frame without waiting for the background or moving the task list", async () => {
    let releaseScene = () => {}, releaseBackground = () => {};
    const sceneGate = new Promise<void>(resolve => { releaseScene = resolve; });
    const backgroundGate = new Promise<void>(resolve => { releaseBackground = resolve; });
    const f = await fixture({ motion: true, prepare: async page => {
      await page.route("**/assets/galaxy-*.js", async route => { await sceneGate; await route.continue(); });
      await page.route("**/assets/galaxy-background-*.webp", async route => { await backgroundGate; await route.continue(); });
    } });
    try {
      const { page } = f;
      await page.getByRole("button", { name: "展开门头", exact: true }).click();
      const loader = page.locator(".task-header-loading"), reveal = page.locator(".task-header-reveal");
      await loader.waitFor(); await settle(page);
      assert.equal(await reveal.getAttribute("aria-busy"), "true");
      const orbit = page.locator(".task-header-loading-orbit i").first();
      assert.equal(await orbit.evaluate(node => getComputedStyle(node).animationPlayState), "running");
      await mkdir(".artifacts/galaxy-integration", { recursive: true });
      await page.screenshot({ path: ".artifacts/galaxy-integration/loading-orbits-1440.png", fullPage: true });
      await page.getByRole("button", { name: "收起门头", exact: true }).click(); await settle(page);
      assert.equal(await orbit.evaluate(node => getComputedStyle(node).animationPlayState), "paused");
      await page.getByRole("button", { name: "展开门头", exact: true }).click(); await settle(page);
      assert.equal(await orbit.evaluate(node => getComputedStyle(node).animationPlayState), "running");
      const bounds = await reveal.boundingBox(), taskBounds = await page.locator(".task-card").first().boundingBox();
      releaseScene();
      await page.waitForFunction(() => {
        const node = document.querySelector(".task-header-renderer");
        const opacity = node ? Number(getComputedStyle(node).opacity) : 0;
        return opacity > 0 && opacity < 1;
      });
      assert.equal(await reveal.getAttribute("aria-busy"), "false");
      assert.equal(await page.locator(".galaxy-scene").getAttribute("data-background-state"), "loading");
      await loader.waitFor({ state: "detached" });
      assert.equal(await page.locator(".task-header-renderer").evaluate(node => (node as HTMLElement).inert), false);
      assert.deepEqual(await reveal.boundingBox(), bounds);
      assert.deepEqual(await page.locator(".task-card").first().boundingBox(), taskBounds);
      await page.screenshot({ path: ".artifacts/galaxy-integration/loading-first-frame.png", fullPage: true });
      releaseBackground();
      await page.waitForFunction(() => getComputedStyle(document.querySelector(".galaxy-background")!).opacity === "1");
      assert.deepEqual(await reveal.boundingBox(), bounds);
      assert.deepEqual(await page.locator(".task-card").first().boundingBox(), taskBounds);
      await page.screenshot({ path: ".artifacts/galaxy-integration/loading-complete.png", fullPage: true });
      assert.deepEqual(f.errors, []);
    } finally { releaseScene(); releaseBackground(); await f.close(); }
  });

  it("keeps mobile loading static for reduced motion and reveals the scene even when its background fails", async () => {
    let releaseScene = () => {};
    const sceneGate = new Promise<void>(resolve => { releaseScene = resolve; });
    const f = await fixture({ prepare: async page => {
      await page.setViewportSize({ width: 390, height: 844 });
      await page.route("**/assets/galaxy-*.js", async route => { await sceneGate; await route.continue(); });
      await page.route("**/assets/galaxy-background-*.webp", route => route.abort());
    } });
    try {
      const { page } = f;
      await page.getByRole("button", { name: "展开门头", exact: true }).click();
      const reveal = page.locator(".task-header-reveal");
      await page.locator(".task-header-loading").waitFor();
      assert.equal(await page.locator(".task-header-loading-orbits").evaluate(node => node.getAnimations({ subtree: true }).length), 0);
      const bounds = await reveal.boundingBox();
      await mkdir(".artifacts/galaxy-integration", { recursive: true });
      await page.screenshot({ path: ".artifacts/galaxy-integration/loading-orbits-390.png", fullPage: true });
      releaseScene();
      await page.waitForFunction(() => document.querySelector(".task-header-reveal")?.getAttribute("data-ready") === "true");
      await page.waitForFunction(() => document.querySelector(".galaxy-scene")?.getAttribute("data-background-state") === "failed");
      assert.equal(await page.locator(".task-header-loading").count(), 0);
      assert.equal(await page.locator(".task-header-renderer").evaluate(node => getComputedStyle(node).opacity), "1");
      assert.deepEqual(await reveal.boundingBox(), bounds);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      assert.deepEqual(f.errors, []);
    } finally { releaseScene(); await f.close(); }
  });

  it("keeps a stable gradient placeholder while the background image loads", async () => {
    const f = await fixture({ prepare: async page => {
      await page.route("**/assets/galaxy-background-*.webp", async route => {
        await new Promise(resolve => setTimeout(resolve, 1200));
        await route.continue();
      });
    } });
    try {
      const { page } = f;
      await page.getByRole("button", { name: "展开门头", exact: true }).click();
      await page.locator(".galaxy-space").waitFor();
      const scene = page.locator(".galaxy-scene");
      assert.equal(await scene.getAttribute("data-background-state"), "loading");
      const loading = await scene.evaluate(element => ({
        height: element.getBoundingClientRect().height,
        opacity: getComputedStyle(element.querySelector(".galaxy-background")!).opacity,
        background: getComputedStyle(element).backgroundImage,
      }));
      assert.ok(loading.height > 0);
      assert.equal(loading.opacity, "0");
      assert.match(loading.background, /radial-gradient/);
      await page.screenshot({ path: ".artifacts/galaxy-integration/loading-background.png", fullPage: true });
      await page.locator(".galaxy-background").evaluate(element => (element as HTMLImageElement).decode());
      await page.waitForFunction(() => document.querySelector(".galaxy-scene")?.getAttribute("data-background-state") === "ready");
      assert.equal(await scene.getAttribute("aria-busy"), "false");
      assert.equal(await scene.locator(".galaxy-background").evaluate(element => getComputedStyle(element).opacity), "1");
      assert.deepEqual(f.errors, []);
    } finally { await f.close(); }
  });
});
