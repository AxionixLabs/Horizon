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
      section{position:relative;width:500px;height:600px;border:1px solid #253540;border-radius:14px;background:radial-gradient(ellipse at 50% 50%,#132737,#07121d)}
      h2{position:absolute;left:20px;top:16px;margin:0;font-size:14px;font-weight:500}canvas{width:500px;height:600px}
      </style></head><body><main>${Array.from({ length: 9 }, (_, i) => `<section><h2 id="label-${i}"></h2><canvas id="phase-${i}" width="500" height="600"></canvas></section>`).join("")}</main><script type="module" src="/test/helpers/galaxy-black-hole-scene.ts"></script></body></html>`);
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
    const variants = await page.evaluate(() => {
      const g = window.blackHoleGallery;
      return { motion: g.diskMotion(),
        deaths: (["stream", "fan", "jet"] as const).map(style => g.sample(18, false, false, style)),
        rays: (["pencil", "knotted", "precessing"] as const).map(jet => ({
          small: g.sample(18, false, false, "jet", jet, .7), large: g.sample(18, false, false, "jet", jet, 1.5),
        })),
        bursts: (["stream", "fan", "jet"] as const).flatMap(style =>
          (["pencil", "knotted", "precessing"] as const).flatMap(jet => [.7, 1.5].flatMap(size =>
            [false, true].map(economy => ({ style, jet, size, economy, peak: g.sample(18, false, economy, style, jet, size), end: g.sample(28, false, economy, style, jet, size) }))))),
        bounds: (["stream", "fan", "jet"] as const).flatMap(style => [4, 8, 12, 18, 24, 28].flatMap(age =>
          [0, 15, 45, 75].map(time => g.sample(age, false, false, style, "precessing", 1.5, time)))),
      };
    });
    assert.ok(variants.motion.every(ratio => ratio > .15), "motion must visibly move a substantial part of the disk within one second");
    assert.equal(new Set(variants.deaths.map(value => value.hash)).size, 3);
    assert.equal(new Set(variants.rays.map(value => value.large.hash)).size, 3);
    for (const ray of variants.rays) assert.ok(ray.large.energy > ray.small.energy * 1.5, "larger stars feed a visibly stronger, longer burst");
    for (const burst of variants.bursts) {
      const label = `${burst.style}/${burst.jet}/${burst.size}/${burst.economy ? "economy" : "normal"}`;
      assert.ok(burst.peak.jetSides.every(pixels => pixels > 10), `${label} must visibly render both jets`);
      assert.deepEqual(burst.end.jetSides, [0, 0], `${label} must fade out both jets at the end`);
    }
    assert.ok(variants.bounds.every(value => value.border === 0), "largest stars and beams never hit the fixed canvas edge");
    const weather = await page.evaluate(() => window.blackHoleGallery.weatherFrames());
    assert.equal(weather.length, 3);
    for (const frame of weather) {
      assert.ok(frame.held, `${frame.mode} must freeze exactly at the same time`);
      assert.ok(frame.core[0]! < 45 && frame.core[1]! < 45 && frame.core[3] === 255, `${frame.mode} must retain an opaque, dark horizon`);
    }
    const benchmark = await page.evaluate(() => Object.fromEntries((["stream", "fan", "jet"] as const).flatMap(style =>
      ([false, true] as const).map(economy => [`${style}-${economy ? "economy" : "normal"}`, window.blackHoleGallery.benchmark(economy, style, "precessing")]))));
    t.diagnostic(`Black-hole draw submission, milliseconds: ${JSON.stringify(benchmark)}`);
    await mkdir(".artifacts/galaxy-black-hole", { recursive: true });
    await writeFile(".artifacts/galaxy-black-hole/tidal-metrics.json", JSON.stringify({ result, variants, benchmark }, null, 2));
    for (const mode of ["events", "jets", "motion", "weather"] as const) {
      await page.evaluate(mode => window.blackHoleGallery.gallery(mode), mode);
      await page.screenshot({ path: `.artifacts/galaxy-black-hole/${mode}.png`, fullPage: true });
    }
    await page.evaluate(() => window.blackHoleGallery.dispose());
    assert.deepEqual(errors, []);
  } finally { await browser.close(); server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); await vite.close(); }
});
