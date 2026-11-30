import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import test from "node:test";
import { createServer as createViteServer } from "vite";
import { chromium } from "playwright-core";
import { listenForBrowser } from "../helpers/browser-server.js";
import type {} from "../helpers/galaxy-black-hole-scene.js";

const executablePath = [chromium.executablePath(), "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "C:/Program Files/Google/Chrome/Application/chrome.exe", "/usr/bin/chromium"].find(existsSync);

test("black-hole disruption renders distinct continuous phases, keeps its shadow and freezes under reduced motion", { skip: !executablePath }, async t => {
  const vite = await createViteServer({ configFile: false, envFile: false, root: process.cwd(), appType: "custom", logLevel: "error", server: { middlewareMode: true, hmr: false, watch: null } });
  const server = createServer((req, res) => {
    if (req.url !== "/") { vite.middlewares(req, res, () => res.writeHead(404).end()); return; }
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.end(`<!doctype html><html><head><style>
      body{margin:20px;background:#060f18;color:#c9d8e0;font:14px system-ui}main{display:grid;grid-template-columns:repeat(3,500px);gap:14px}
      section{position:relative;width:500px;height:400px;border:1px solid #253540;border-radius:14px;background:radial-gradient(ellipse at 50% 50%,#132737,#07121d)}
      h2{position:absolute;left:20px;top:16px;margin:0;font-size:14px;font-weight:500}canvas{width:500px;height:400px}
      </style></head><body><main>${[[0,"静息 · 吸积盘"],[4,"接近 · 掠入引力场"],[8,"潮汐拉伸"],[12,"撕裂 · 碎片流束"],[17,"吸积爆发 · 双向射流"],[24,"消散 · 余辉"]].map(([age,title])=>`<section><h2>${title}</h2><canvas id="phase-${age}" width="500" height="400"></canvas></section>`).join("")}</main><script type="module" src="/test/helpers/galaxy-black-hole-scene.ts"></script></body></html>`);
  });
  const base = await listenForBrowser(server), browser = await chromium.launch({ executablePath, headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1570, height: 860 } }), errors: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.goto(base); await page.waitForFunction(() => Boolean(window.blackHoleGallery));
    const result = await page.evaluate(() => {
      const g = window.blackHoleGallery;
      g.sample(2);
      return { phases: [0, 4, 8, 12, 17, 24, 28].map(age => ({ age, ...g.sample(age) })),
        first: g.sample(17), held: g.sample(17), reduced: g.sample(0, true), later: g.sample(17, true),
        economy: g.sample(17.1, false, true), normal: g.sample(17.2) };
    });
    assert.deepEqual(result.first, result.held);
    assert.deepEqual(result.reduced, result.later);
    assert.equal(new Set(result.phases.map(phase => phase.hash)).size, 7);
    assert.ok(result.phases[4]!.outside > 150, "jets extend beyond the quiet disk");
    assert.equal(result.phases[6]!.outside, 0, "debris clears after the encounter");
    assert.ok(result.economy.outside > result.normal.outside * .6, "small devices retain the jet silhouette");
    for (const phase of result.phases) assert.ok(phase.core[0]! < 45 && phase.core[1]! < 45, "the event horizon remains dark through the burst");
    const benchmark = await page.evaluate(() => ({ normal: window.blackHoleGallery.benchmark(false), economy: window.blackHoleGallery.benchmark(true) }));
    t.diagnostic(`Black-hole draw submission, milliseconds: ${JSON.stringify(benchmark)}`);
    await mkdir(".artifacts/galaxy-black-hole", { recursive: true });
    await writeFile(".artifacts/galaxy-black-hole/tidal-metrics.json", JSON.stringify({ result, benchmark }, null, 2));
    await page.evaluate(() => window.blackHoleGallery.gallery());
    await page.screenshot({ path: ".artifacts/galaxy-black-hole/tidal-evolution.png" });
    await page.evaluate(() => window.blackHoleGallery.dispose());
    assert.deepEqual(errors, []);
  } finally { await browser.close(); server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); await vite.close(); }
});
