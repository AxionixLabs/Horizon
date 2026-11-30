import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { createServer } from "node:http";
import { test } from "node:test";
import { createServer as createViteServer } from "vite";
import { chromium } from "playwright-core";
import { listenForBrowser } from "../helpers/browser-server.js";
import type {} from "../helpers/galaxy-effects-scene.js";

const executablePath = [chromium.executablePath(), "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "C:/Program Files/Google/Chrome/Application/chrome.exe", "/usr/bin/chromium"].find(existsSync);

test("six ambient effects render deterministically, preserve logos, fit budgets and release their background layer", { skip: !executablePath }, async () => {
  const vite = await createViteServer({ configFile: false, envFile: false, root: process.cwd(), appType: "custom", logLevel: "error", server: { middlewareMode: true, hmr: false, watch: null } });
  const server = createServer((req, res) => {
    if (req.url !== "/") { vite.middlewares(req, res, () => { res.writeHead(404).end(); }); return; }
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.end(`<!doctype html><html><head><style>
      body{margin:24px;background:#0b1721;color:#c5d5df;font:14px system-ui}main{display:grid;grid-template-columns:repeat(3,320px);gap:20px}
      section{position:relative;width:320px;height:240px;border:1px solid #233845;background:radial-gradient(ellipse at 60% 40%,#1b2d3b,#08141e);overflow:hidden;border-radius:12px}
      h2{position:absolute;left:16px;top:12px;margin:0;font-size:14px;z-index:1}canvas{position:absolute;inset:0;width:100%;height:100%;pointer-events:none}
      @media(max-width:700px){main{grid-template-columns:320px}}
      </style></head><body><main>${[["wanderer", "流浪天体"], ["glint", "星环微光"], ["ocean", "海面反光"], ["clouds", "云团演化"], ["echo", "远星光回声"], ["probe", "探测器掠过"]].map(([kind, title]) => `<section id="${kind}"><h2>${title}</h2>${kind === "wanderer" || kind === "echo" ? "" : '<canvas width="320" height="240"></canvas>'}</section>`).join("")}</main><script type="module" src="/test/helpers/galaxy-effects-scene.ts"></script></body></html>`);
  });
  const base = await listenForBrowser(server), browser = await chromium.launch({ executablePath, headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1080, height: 600 } }), errors: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.goto(base); await page.waitForFunction(() => Boolean(window.effectsGallery));
    const result = await page.evaluate(() => {
      const g = window.effectsGallery;
      const local = ["ocean", "clouds", "glint", "probe"] as const;
      return {
        attention: (["blocked", "paused", "ready"] as const).map(kind => ({ kind, first: g.attention(kind, 1), next: g.attention(kind, 2), still: g.attention(kind, 1, true), later: g.attention(kind, 20, true) })),
        samples: local.map(kind => { const age = kind === "glint" ? 2.3 : kind === "clouds" ? 12 : 7; return { kind, first: g.sample(kind, age), replay: g.sample(kind, age), changed: g.sample(kind, age + .6), reduced: g.sample(kind, age, true), economy: g.sample(kind, age, false, false, true) }; }),
        logos: [g.sample("ocean", 7, false, true), g.sample("clouds", 12, false, true)],
        distant: (["wanderer", "echo"] as const).map(kind => ({ kind, first: g.distant(kind, 10), replay: g.distant(kind, 10), busy: g.distant(kind, 10.1, true), start: g.distant(kind, 0), end: g.distant(kind, 20) })),
        priority: g.distantPriority(),
      };
    });
    for (const sample of result.samples) {
      assert.ok(sample.first.nonzero > 0, sample.kind); assert.deepEqual(sample.first, sample.replay, sample.kind);
      assert.notEqual(sample.first.hash, sample.changed.hash, sample.kind);
      assert.equal(sample.reduced.nonzero, 0, sample.kind); assert.ok(sample.economy.spent <= 24 && sample.first.spent <= 48);
    }
    for (const signal of result.attention) {
      assert.ok(signal.first.nonzero > 0 && signal.still.nonzero > 0, signal.kind);
      assert.notEqual(signal.first.hash, signal.next.hash, `${signal.kind} has visible movement`);
      assert.deepEqual(signal.still, signal.later, `${signal.kind} is stable under reduced motion`);
      assert.equal(signal.first.center, false, "signals never obscure the project logo");
      assert.equal(signal.first.opacity, 1, "markers leave the next painter's opacity intact");
    }
    assert.ok(result.logos.every(sample => sample.nonzero === 0), "surface effects never paint on uploaded logos");
    for (const sample of result.distant) {
      assert.ok(sample.first.nonzero > 0, sample.kind); assert.equal(sample.first.nonzero, sample.replay.nonzero);
      assert.ok(Math.abs(sample.first.total - sample.replay.total) / sample.first.total < .02, "GPU/CPU readback rounding does not change the visitor's position or brightness");
      assert.notEqual(sample.first.hash, sample.busy.hash, "business activity dims the visitor");
      assert.equal(sample.start.nonzero, 0); assert.equal(sample.end.nonzero, 0);
    }
    assert.deepEqual(result.priority.start, result.priority.held, "priority changes cannot move a frozen frame");
    assert.deepEqual(result.priority.dim, result.priority.heldDim);
    assert.notEqual(result.priority.start.hash, result.priority.first.hash);
    assert.notEqual(result.priority.dim.hash, result.priority.recovered.hash);
    assert.ok(result.priority.first.energy > result.priority.start.energy * .7 && result.priority.first.energy < result.priority.start.energy, "the first step dims gently rather than jumping to one-quarter brightness");
    assert.ok(result.priority.dim.energy < result.priority.start.energy * .4);
    assert.ok(result.priority.recovered.energy > result.priority.start.energy * .9);
    await page.evaluate(() => { const g = window.effectsGallery; g.sample("ocean", 7); g.sample("clouds", 12); g.sample("glint", 2.3); g.sample("probe", 7); g.distant("wanderer", 10); g.distant("echo", 10); g.decorate(); });
    await mkdir(".artifacts/galaxy-events", { recursive: true });
    await page.screenshot({ path: ".artifacts/galaxy-events/six-effects.png" });
    await page.evaluate(() => window.effectsGallery.resizeSky(3840, 2160));
    assert.ok(await page.locator(".galaxy-distant-events").evaluateAll(nodes => nodes.every(node => (node as HTMLCanvasElement).width * (node as HTMLCanvasElement).height <= 1280 * 720)));
    await page.evaluate(() => window.effectsGallery.dispose());
    assert.equal(await page.locator(".galaxy-distant-events").count(), 0); assert.deepEqual(errors, []);
  } finally { await browser.close(); server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); await vite.close(); }
});
