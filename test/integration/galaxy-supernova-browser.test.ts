import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { createServer } from "node:http";
import test from "node:test";
import { createServer as createViteServer } from "vite";
import { chromium } from "playwright-core";
import { listenForBrowser } from "../helpers/browser-server.js";
import type {} from "../helpers/galaxy-supernova-scene.js";

const executablePath = [chromium.executablePath(), "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "/usr/bin/chromium"].find(existsSync);
test("supernovae evolve into visible varied remnants without handoff flashes, layout shifts or unbounded canvases", { skip: !executablePath }, async t => {
  const vite = await createViteServer({ configFile: false, envFile: false, root: process.cwd(), appType: "custom", logLevel: "error", server: { middlewareMode: true, hmr: false, watch: null } });
  const server = createServer((req, res) => {
    if (req.url !== "/") { vite.middlewares(req, res, () => res.writeHead(404).end()); return; }
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.end(`<!doctype html><html><head><link rel="stylesheet" href="/frontend/features/task-header/galaxy/ui/galaxy.css"><style>
      body{margin:0;background:#07121d}#scene{position:relative;overflow:hidden;background:radial-gradient(ellipse at 50% 50%,#102231,#060f1a)}
      button{position:absolute;z-index:2;top:85%;left:45%;padding:12px;border:1px solid #638b98;background:#142731;color:#e3edf0;border-radius:8px}
      </style></head><body><main id="scene"><button id="task" onclick="this.dataset.clicked='true'">项目任务</button></main><script type="module" src="/test/helpers/galaxy-supernova-scene.ts"></script></body></html>`);
  });
  const base = await listenForBrowser(server), browser = await chromium.launch({ executablePath, headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1080, height: 600 } }), errors: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.addInitScript(() => {
      // Pixel assertions require a stable raster backend during repeated readbacks.
      const context = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, kind: string, options?: unknown) {
        return Reflect.apply(context, this, [kind, kind === "2d" && this.width === 1 && this.height === 1
          ? { ...(options as CanvasRenderingContext2DSettings), willReadFrequently: true } : options]);
      } as typeof context;
      const create = document.createElement.bind(document), canvases: HTMLCanvasElement[] = [];
      document.createElement = ((tag: string, options?: ElementCreationOptions) => {
        const node = create(tag, options); if (node instanceof HTMLCanvasElement) canvases.push(node); return node;
      }) as typeof document.createElement;
      Object.defineProperty(window, "supernovaCanvases", { value: canvases });
    });
    await page.goto(base); await page.waitForFunction(() => Boolean(window.supernovaGallery));
    assert.deepEqual(errors, []);
    await mkdir(".artifacts/galaxy-supernova", { recursive: true });
    const before = await page.locator("#task").boundingBox(), hashes = new Set<number>();
    for (const style of ["shell", "filament", "bipolar", "ring"] as const) {
      const samples = await page.evaluate(style => {
        const g = window.supernovaGallery;
        return [0, 5, 8.5, 10.5, 16, 30, 50, 100, 300].map(age => { g.seek(style, age); return g.pixels(); });
      }, style);
      assert.equal(samples[0]!.nonzero, 0); assert.equal(samples.at(-1)!.nonzero, 0);
      assert.ok(samples[1]!.energy > 100 && samples[3]!.energy > samples[1]!.energy * 4, "the flash follows a visible precursor");
      assert.ok(samples[6]!.nonzero > 2500 && samples[7]!.nonzero > 2500, "a resolved cloud outlives the explosion");
      assert.ok(samples.every(sample => sample.brightFraction < .035), "the bright core stays local");
      hashes.add(samples[6]!.hash);
      const prelude = await page.evaluate(style => {
        const g = window.supernovaGallery;
        return [1.5, 3.5, 5, 6.5, 8.3, 10.5].map(age => { g.seek(style, age); return { age, ...g.pixels() }; });
      }, style);
      assert.ok(prelude[2]!.energy > prelude[0]!.energy * 5, "buildup must visibly brighten beyond the first distant star");
      assert.ok(prelude[2]!.outerEnergy > prelude[0]!.outerEnergy * 4, "the distant corona visibly grows without enlarging the stellar disk");
      assert.ok(prelude[4]!.energy < prelude[2]!.energy * .3, "collapse visibly dims before the ignition");
      assert.ok(prelude[5]!.energy > prelude[2]!.energy * 4, "the blast still clearly exceeds the brighter precursor");
      for (const [name, age] of [["emerge", 1.5], ["swell", 3.5], ["unstable", 5], ["collapse", 6.5], ["hush", 8.3], ["ignition", 10.5]] as const) {
        await page.evaluate(({ style, age }) => window.supernovaGallery.seek(style, age), { style, age });
        await page.screenshot({ path: `.artifacts/galaxy-supernova/${style}-prelude-${name}.png` });
      }
      const handoff = await page.evaluate(style => {
        const g = window.supernovaGallery;
        g.seek(style, 50); const live = g.pixels(); g.draw(style, 50, false, true); const retired = g.pixels();
        g.draw(style, 50, false, true, true); const held = g.pixels();
        g.draw(style, 50.1, false, true, true); const first = g.pixels();
        for (let i = 2; i <= 15; i++) g.draw(style, 50 + i / 10, false, true, true);
        return { live, retired, held, first, dim: g.pixels() };
      }, style);
      assert.deepEqual(handoff.live, handoff.retired, "the first remnant frame uses exactly the same geometry and cache");
      assert.deepEqual(handoff.retired, handoff.held, "paused brightness cannot jump when a business signal arrives");
      assert.ok(handoff.first.energy > handoff.live.energy * .7 && handoff.dim.energy < handoff.live.energy * .5);
      const motion = await page.evaluate(style => window.supernovaGallery.remnantMotion(style), style);
      assert.equal(motion.held, 0, "inspection freezes the moving gas and dust exactly");
      assert.ok(motion.nextFrame < .025, `${style} gas must not flicker between adjacent frames`);
      assert.ok(motion.evolved > .025, `${style} remnant must visibly evolve after the explosion has ended`);
      for (const [name, age] of [["precursor", 5], ["burst", 10.5], ["ejecta", 19], ["nebula", 50]] as const) {
        await page.evaluate(({ style, age }) => window.supernovaGallery.seek(style, age), { style, age });
        await page.screenshot({ path: `.artifacts/galaxy-supernova/${style}-${name}.png` });
      }
    }
    assert.equal(hashes.size, 4);
    assert.deepEqual(await page.locator("#task").boundingBox(), before);
    await page.locator("#task").click(); assert.equal(await page.locator("#task").getAttribute("data-clicked"), "true");
    t.diagnostic(`Supernova draw submission ms: ${JSON.stringify(await page.evaluate(() => window.supernovaGallery.benchmark()))}`);
    t.diagnostic(`Three simultaneous layers under native RAF, ms: ${JSON.stringify(await page.evaluate(() => window.supernovaGallery.animate()))}`);
    const allocated = () => page.evaluate(() => (window as unknown as { supernovaCanvases: HTMLCanvasElement[] }).supernovaCanvases.filter(canvas => canvas.width > 1 && canvas.height > 1).length);
    const crowdedMemory = await allocated();
    await page.evaluate(() => { for (let variant = 1; variant <= 8; variant++) window.supernovaGallery.seek("shell", 50, false, variant); });
    assert.ok(await allocated() < crowdedMemory, "replaced remnants release their textures rather than accumulating caches");
    await page.setViewportSize({ width: 390, height: 600 });
    await page.evaluate(() => { window.supernovaGallery.resize(390, 600); window.supernovaGallery.seek("filament", 50, true); });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);
    await page.screenshot({ path: ".artifacts/galaxy-supernova/mobile.png" });
    const quality = await page.evaluate(() => {
      const g = window.supernovaGallery; g.seek("shell", 50); const full = g.pixels(); g.draw("shell", 50, true); return { full, economy: g.pixels() };
    });
    assert.ok(quality.economy.energy > quality.full.energy * .7, "economy mode retains the cloud texture");
    await page.evaluate(() => { window.supernovaGallery.resize(3840, 2160); window.supernovaGallery.seek("ring", 30); });
    assert.ok(await page.locator(".galaxy-distant-events").evaluate(node => (node as HTMLCanvasElement).width * (node as HTMLCanvasElement).height <= 1280 * 720));
    await page.evaluate(() => window.supernovaGallery.clear()); assert.equal(await page.evaluate(() => window.supernovaGallery.pixels().nonzero), 0);
    await page.evaluate(() => window.supernovaGallery.dispose()); assert.equal(await page.locator("canvas").count(), 0);
    assert.equal(await allocated(), 0, "all offscreen rasters are released on teardown");
    assert.deepEqual(errors, []);
  } finally { await browser.close(); server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); await vite.close(); }
});
