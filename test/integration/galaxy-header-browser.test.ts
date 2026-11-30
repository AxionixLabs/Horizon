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
  async function fixture(options: { empty?: boolean; motion?: boolean; prepare?: (page: Page) => Promise<void> } = {}) {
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
    return { page, service, logos, errors, requests, async close() { await context.close(); server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); await app.dispose(); } };
  }

  it("loads only on expansion and shares real project/business filters with the task list", async () => {
    const f = await fixture();
    try {
      const { page, service } = f;
      assert.equal(await page.locator(".task-hero-toggle").getAttribute("aria-expanded"), "false");
      assert.equal(f.requests.some(url => /\/assets\/galaxy-/.test(url)), false);
      await expand(page);
      assert.equal(await page.locator(".galaxy-system").count(), 3);
      assert.equal(await page.locator('[data-system="ai"], [data-system="community"]').count(), 0);
      assert.deepEqual(await page.locator('[data-scene="web"] .galaxy-planet').evaluateAll(nodes => nodes.map(node => node.getAttribute("aria-label")?.split("，")[0])), ["查看 ERP Q7 任务", "查看 ERP Q8 任务", "查看 ERP Q9 任务", "查看 智能客服 任务"]);
      assert.equal(await page.locator(".galaxy-planet").count(), 19, "configured projects plus the two registered modules");
      const home = (await service.board()).projects.find(project => project.name === "Neewer Home")!;
      const node = page.locator(`[data-node="project:${home.id}"]`);
      await node.click();
      assert.equal(await node.getAttribute("aria-pressed"), "true");
      assert.equal(await page.locator(".task-card").count(), 1);
      await page.locator('[data-system="web"]').click();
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
        assert.equal(enlarged.height, 500);
        assert.ok(inner.height <= enlarged.height && inner.y >= enlarged.y);
        await page.keyboard.press("Escape"); await settle(page);
        assert.equal(await page.locator(".galaxy-space").getAttribute("data-instance"), "retained");
        assert.equal((await page.locator(".task-header-content").boundingBox())!.height, host.height);
        await page.getByRole("button", { name: "收起门头", exact: true }).click();
        assert.equal((await page.locator(".task-hero").boundingBox())!.height, 44);
      }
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
      assert.deepEqual(await list.boundingBox(), position);
      assert.equal(await page.locator(".task-header-tools button").count(), 0);
      await page.getByRole("button", { name: "重新加载星图", exact: true }).click();
      await page.locator(".galaxy-space").waitFor(); await settle(page);
      assert.equal(await list.getAttribute("data-instance"), "retained");
      assert.deepEqual(await list.boundingBox(), position);
      assert.deepEqual(f.errors, []);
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

  it("links both special planets to independent placeholder pages and preserves scope on return", async () => {
    const f = await fixture();
    try {
      const { page, service } = f; await expand(page);
      const project = (await service.board()).projects[0]!;
      await page.locator(`[data-node="project:${project.id}"]`).click();
      await mkdir(".artifacts/galaxy-integration", { recursive: true });
      for (const [id, title] of [["plants", "植间来信"], ["assets", "资产管理"]] as const) {
        await page.locator(`[data-node="module:${id}"]`).click();
        await page.getByRole("heading", { name: title, exact: true }).waitFor();
        assert.equal(new URL(page.url()).hash, `#${id}`);
        assert.equal(await page.locator(`.platform-sidebar a[href="#${id}"]`).getAttribute("aria-current"), "page");
        assert.equal(await page.locator(`[data-module-placeholder="${id}"]`).getByText("功能待开发", { exact: true }).count(), 1);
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
        await page.locator(`[data-module-placeholder="${id}"]`).waitFor();
        assert.equal(await page.locator(".galaxy-space").count(), 0, "deep links do not load the task scene");
      }
      assert.equal(f.requests.some(url => /\/api\/.*\/(plants|assets)(?:\/|$)/.test(url)), false, "placeholders do not invent business APIs");
      assert.deepEqual(f.errors, []);
    } finally { await f.close(); }
  });

  it("shows only registered module planets in an empty installation", async () => {
    const f = await fixture({ empty: true });
    try {
      await expand(f.page);
      assert.equal(await f.page.locator(".galaxy-system").count(), 1);
      assert.equal(await f.page.locator(".galaxy-planet").count(), 2);
      assert.equal(await f.page.locator('[data-node^="project:"]').count(), 0);
      assert.equal(await f.page.locator(".task-card").count(), 0);
      assert.deepEqual(f.errors, []);
    } finally { await f.close(); }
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

