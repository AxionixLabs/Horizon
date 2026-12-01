import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { createServer } from "node:http";
import test from "node:test";
import { createServer as createViteServer } from "vite";
import { chromium } from "playwright-core";
import { listenForBrowser } from "../helpers/browser-server.js";
import type {} from "../helpers/galaxy-vacuum-scene.js";

const executablePath = [chromium.executablePath(), "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "/usr/bin/chromium"].find(existsSync);
test("vacuum variants stay behind controls, render smoothly in both qualities and release bounded resources", { skip: !executablePath }, async t => {
  const vite = await createViteServer({ configFile: false, envFile: false, root: process.cwd(), appType: "custom", logLevel: "error", server: { middlewareMode: true, hmr: false, watch: null } });
  const server = createServer((req, res) => {
    if (req.url !== "/") { vite.middlewares(req, res, () => res.writeHead(404).end()); return; }
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.end(`<!doctype html><html><head><link rel="stylesheet" href="/frontend/features/task-header/galaxy/ui/galaxy.css"><style>
      body{margin:0;background:#07121d}#scene{position:relative;overflow:hidden;background:radial-gradient(ellipse at 50% 50%,#142c3a,#07121d)}
      button{position:absolute;z-index:2;top:50%;left:45%;padding:12px;border:1px solid #638b98;background:#142731;color:#e3edf0;border-radius:8px}
      </style></head><body><main id="scene"><button id="task" onclick="this.dataset.clicked='true'">项目任务</button></main><script type="module" src="/test/helpers/galaxy-vacuum-scene.ts"></script></body></html>`);
  });
  const base = await listenForBrowser(server), browser = await chromium.launch({ executablePath, headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1080, height: 600 } }), errors: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.goto(base); await page.waitForFunction(() => Boolean(window.vacuumGallery));
    const before = await page.locator("#task").boundingBox();
    const variants = await page.evaluate(() => (["bubble", "shear", "fold"] as const).map(style => {
      const g = window.vacuumGallery;
      g.clear();
      return { style, start: g.sample(style, 0), first: g.sample(style, .4), replay: g.sample(style, .4), next: g.sample(style, .42),
        economy: g.sample(style, .4, true), variation: g.sample(style, .4, false, false, 1), end: g.sample(style, 1) };
    }));
    for (const v of variants) {
      assert.equal(v.start.nonzero, 0); assert.equal(v.end.nonzero, 0);
      assert.ok(v.first.nonzero > 1000 && v.economy.nonzero > 1000);
      assert.deepEqual(v.first, v.replay);
      assert.notEqual(v.first.hash, v.next.hash); assert.notEqual(v.first.hash, v.variation.hash);
      assert.ok(v.first.maxAlpha < 190 && v.first.brightFraction < .01, "thin transparent fronts cannot turn into an opaque flash");
      assert.ok(v.economy.energy > v.first.energy * .7, "economy mode preserves the main front");
    }
    assert.equal(new Set(variants.map(v => v.first.hash)).size, 3);
    const priority = await page.evaluate(() => {
      const g = window.vacuumGallery;
      g.clear();
      const start = g.sample("bubble", .3), held = g.sample("bubble", .3, false, true);
      const first = g.sample("bubble", .3 + .1 / 35, false, true);
      for (let i = 2; i <= 15; i++) g.draw("bubble", .3 + i * .1 / 35, false, true);
      const dim = g.sample("bubble", .3 + 1.5 / 35, false, true);
      return { start, held, first, dim };
    });
    assert.deepEqual(priority.start, priority.held, "changing business priority cannot alter a paused frame");
    assert.ok(priority.first.energy < priority.start.energy && priority.first.energy > priority.start.energy * .7);
    assert.ok(priority.dim.energy < priority.start.energy * .5, "business signals gently subdue the long background visit");
    assert.deepEqual(await page.locator("#task").boundingBox(), before);
    await page.evaluate(() => window.vacuumGallery.draw("fold", .4));
    await page.locator("#task").click(); assert.equal(await page.locator("#task").getAttribute("data-clicked"), "true");
    await mkdir(".artifacts/galaxy-vacuum", { recursive: true });
    for (const style of ["bubble", "shear", "fold"] as const) {
      await page.evaluate(style => window.vacuumGallery.draw(style, .38), style);
      await page.screenshot({ path: `.artifacts/galaxy-vacuum/${style}.png` });
    }
    t.diagnostic(`Vacuum draw submission, milliseconds: ${JSON.stringify(await page.evaluate(() => window.vacuumGallery.benchmark()))}`);
    await page.setViewportSize({ width: 390, height: 600 });
    await page.evaluate(() => { window.vacuumGallery.resize(390, 600); window.vacuumGallery.draw("shear", .4, true); });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);
    await page.screenshot({ path: ".artifacts/galaxy-vacuum/mobile.png" });
    await page.evaluate(() => { window.vacuumGallery.resize(3840, 2160); window.vacuumGallery.draw("fold", .4); });
    assert.ok(await page.locator(".galaxy-distant-events").evaluate(node => (node as HTMLCanvasElement).width * (node as HTMLCanvasElement).height <= 1280 * 720));
    await page.evaluate(() => window.vacuumGallery.clear());
    assert.equal(await page.locator(".galaxy-distant-events").evaluate(node => {
      const canvas = node as HTMLCanvasElement;
      return canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height).data.some(value => value !== 0);
    }), false);
    await page.evaluate(() => window.vacuumGallery.dispose());
    assert.equal(await page.locator(".galaxy-distant-events").count(), 0); assert.deepEqual(errors, []);
  } finally { await browser.close(); server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); await vite.close(); }
});
