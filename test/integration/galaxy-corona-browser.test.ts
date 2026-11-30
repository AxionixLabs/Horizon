import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { test } from "node:test";
import { createServer as createViteServer } from "vite";
import { chromium } from "playwright-core";
import { listenForBrowser } from "../helpers/browser-server.js";
import type {} from "../helpers/galaxy-corona-scene.js";

const executablePath = [chromium.executablePath(), "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "C:/Program Files/Google/Chrome/Application/chrome.exe", "/usr/bin/chromium"].find(existsSync);

test("corona contours visibly evolve, freeze without drift and retain their shape under small drawing budgets", { skip: !executablePath }, async t => {
  const vite = await createViteServer({ configFile: false, envFile: false, root: process.cwd(), appType: "custom", logLevel: "error", server: { middlewareMode: true, hmr: false, watch: null } });
  const server = createServer((req, res) => {
    if (req.url !== "/") { vite.middlewares(req, res, () => { res.writeHead(404).end(); }); return; }
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.end(`<!doctype html><html><head><style>
      body{margin:24px;background:#09141c;color:#c5d5df;font:14px system-ui}main{display:grid;grid-template-columns:repeat(3,320px);gap:16px}
      section{position:relative;width:320px;height:280px;border:1px solid #233845;border-radius:12px;background:radial-gradient(ellipse at 50% 50%,#172c3b,#09141c)}
      h2{position:absolute;left:16px;top:12px;margin:0;font-size:13px;font-weight:500}canvas{width:320px;height:280px}#probe{display:none}
      </style></head><body><main>${[["app", "App · 流束"], ["web", "Web · 磁弧"], ["productivity", "效能 · 冠羽"]].flatMap(([id, title]) => [0, 4, 9].map(time => `<section><h2>${title} / ${time}s</h2><canvas id="${id}-${time}" width="320" height="280"></canvas></section>`)).join("")}</main><canvas id="probe" width="320" height="280"></canvas><script type="module" src="/test/helpers/galaxy-corona-scene.ts"></script></body></html>`);
  });
  const base = await listenForBrowser(server), browser = await chromium.launch({ executablePath, headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1040, height: 930 } }), errors: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.goto(base); await page.waitForFunction(() => Boolean(window.coronaGallery));
    const result = await page.evaluate(() => {
      const g = window.coronaGallery;
      // Prime cached-canvas readback before comparing exact pixels across held frames.
      for (const id of ["app", "web", "productivity"] as const) g.sample(id, 2);
      return (["app", "web", "productivity"] as const).map(id => ({ id,
        first: g.sample(id, 2), replay: g.sample(id, 2), next: g.sample(id, 6), flare: g.sample(id, 2, { flare: true }),
        reduced: g.sample(id, 2, { reduced: true }), later: g.sample(id, 60, { reduced: true, flare: true }),
        economy: g.sample(id, 2, { economy: true }), economyNext: g.sample(id, 6, { economy: true }),
        budgets: Array.from({ length: 8 }, (_, budget) => ({ budget, ...g.sample(id, 2, { budget }) })),
      }));
    });
    for (const r of result) {
      assert.deepEqual(r.first, r.replay, `${r.id} freezes at the same clock time`);
      assert.notEqual(r.first.hash, r.next.hash); assert.notEqual(r.first.hash, r.flare.hash);
      assert.ok(r.first.outer > 60, `${r.id} has visible extended contours`);
      assert.deepEqual(r.reduced, r.later, "reduced motion also suppresses flare activity");
      assert.notEqual(r.economy.hash, r.economyNext.hash, "economic mode retains shape animation");
      assert.ok(r.economy.outer > r.first.outer * .75, "economic mode does not delete the corona silhouette");
      for (const b of r.budgets) { assert.ok(b.spent <= b.budget); assert.equal(b.draws, b.spent, "every submitted draw consumes the shared allowance"); }
      assert.equal(r.budgets[0]!.nonzero, 0);
    }
    const benchmark = await page.evaluate(() => ({ normal: window.coronaGallery.benchmark(false), economy: window.coronaGallery.benchmark(true) }));
    t.diagnostic(`Three-corona draw submission, milliseconds: ${JSON.stringify(benchmark)}`);
    await mkdir(".artifacts/galaxy-corona", { recursive: true });
    await writeFile(".artifacts/galaxy-corona/metrics.json", JSON.stringify({ result, benchmark }, null, 2));
    await page.evaluate(() => window.coronaGallery.gallery());
    await page.screenshot({ path: ".artifacts/galaxy-corona/evolution.png" });
    await page.evaluate(() => window.coronaGallery.dispose()); assert.deepEqual(errors, []);
  } finally { await browser.close(); server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); await vite.close(); }
});
