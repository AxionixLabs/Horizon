import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { it } from "node:test";
import { chromium, type Page } from "playwright-core";
import { overtimeFixture } from "../helpers/overtime-fixture.js";

const executablePath = [chromium.executablePath(), "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "/usr/bin/chromium"].find(existsSync);
const terrain = (page: Page) => page.locator(".time-terrain");
const waitForMotion = (page: Page, state: string) => page.waitForFunction(state => document.querySelector(".time-terrain")?.getAttribute("data-motion") === state, state);
async function clockChange(page: Page) {
  return terrain(page).evaluate(async node => {
    const svg = node as SVGSVGElement, before = svg.getCurrentTime();
    await new Promise(resolve => setTimeout(resolve, 240));
    return svg.getCurrentTime() - before;
  });
}

it("flows continuously across months, holds layout and pauses without losing its place", { skip: !executablePath, timeout: 60000 }, async () => {
  const f = await overtimeFixture(), browser = await chromium.launch({ headless: true, executablePath });
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, reducedMotion: "no-preference" });
    await context.addCookies([{ name: "overtime_session", value: f.cookies.member!.slice("overtime_session=".length), url: f.base }]);
    const page = await context.newPage(); page.setDefaultTimeout(8000);
    const errors: string[] = []; page.on("pageerror", error => errors.push(error.message));
    await page.goto(`${f.base}/management#overtime`); await page.locator('.ledger[aria-busy="false"]').waitFor(); await waitForMotion(page, "running");
    const bounds = await terrain(page).boundingBox(), first = await page.locator(".month-art").first().boundingBox(), last = await page.locator(".month-art").last().boundingBox();
    assert(bounds && first && last); assert(Math.abs(bounds.x - first.x) < 1); assert(Math.abs(bounds.x + bounds.width - last.x - last.width) < 1);
    assert.equal(bounds.y, first.y); assert.equal(bounds.y, last.y); assert.equal(bounds.height, first.height);
    const sample = await terrain(page).evaluate(async node => {
      const path = node.querySelector("path")!, svg = node as SVGSVGElement;
      const start = path.getPointAtLength(450).y, size = svg.getBoundingClientRect().toJSON();
      const times: number[] = [], longTasks: number[] = [];
      const observer = new PerformanceObserver(list => longTasks.push(...list.getEntries().map(entry => entry.duration)));
      observer.observe({ type: "longtask" });
      while (times.length < 120) times.push(await new Promise<number>(resolve => requestAnimationFrame(resolve)));
      observer.disconnect();
      return { movement: Math.abs(path.getPointAtLength(450).y - start), size, endSize: svg.getBoundingClientRect().toJSON(), intervals: times.slice(1).map((value, i) => value - times[i]!), longTasks };
    });
    assert(sample.movement > .1, "the rendered contours actually move"); assert.deepEqual(sample.size, sample.endSize, "flow must not move the layout");
    await mkdir(".artifacts/overtime-terrain", { recursive: true });
    await writeFile(".artifacts/overtime-terrain/performance.json", JSON.stringify(sample, null, 2));
    await page.locator(".month-slice").nth(4).click(); await page.locator(".month-slice").nth(4).hover();
    assert.equal(await page.locator(".month-slice").nth(4).getAttribute("aria-pressed"), "true");
    assert.deepEqual(await terrain(page).boundingBox(), bounds, "selection does not displace the continuous terrain");
    assert(await clockChange(page) > .1);

    const seam = await terrain(page).evaluate(async node => {
      const svg = node as SVGSVGElement, paths = Array.from(svg.querySelectorAll("g > path:first-child"));
      svg.pauseAnimations();
      const differences: number[] = [];
      for (const path of paths) {
        const duration = Number.parseFloat(path.querySelector("animate")!.getAttribute("dur")!);
        const points: number[][] = [];
        for (const time of [duration - .001, duration + .001]) {
          svg.setCurrentTime(time); await new Promise(requestAnimationFrame);
          points.push([180, 450, 760, 1100].map(at => (path as SVGPathElement).getPointAtLength(at).y));
        }
        differences.push(...points[0]!.map((value, i) => Math.abs(value - points[1]![i]!)));
      }
      svg.setCurrentTime(4); svg.unpauseAnimations(); return differences;
    });
    assert(Math.max(...seam) < .03, "every layer joins its loop without a visible jump");
    await page.emulateMedia({ reducedMotion: "reduce" }); await waitForMotion(page, "paused"); assert(Math.abs(await clockChange(page)) < .01);
    const held = await terrain(page).evaluate(node => (node as SVGSVGElement).getCurrentTime());
    await page.emulateMedia({ reducedMotion: "no-preference" }); await waitForMotion(page, "running");
    assert(await terrain(page).evaluate(node => (node as SVGSVGElement).getCurrentTime()) >= held, "resume continues the previous position");
    await page.evaluate(() => { Object.defineProperty(document, "hidden", { configurable: true, value: true }); document.dispatchEvent(new Event("visibilitychange")); });
    await waitForMotion(page, "paused"); assert(Math.abs(await clockChange(page)) < .01);
    await page.evaluate(() => { Reflect.deleteProperty(document, "hidden"); document.dispatchEvent(new Event("visibilitychange")); }); await waitForMotion(page, "running");

    await page.getByRole("button", { name: "下一年", exact: true }).click(); await page.locator('.ledger[aria-busy="false"]').waitFor(); await waitForMotion(page, "running");
    assert.equal(await terrain(page).count(), 1); assert(await clockChange(page) > .1);
    await page.locator(".year-panel").screenshot({ path: ".artifacts/overtime-terrain/desktop.png" });
    await page.setViewportSize({ width: 390, height: 500 });
    await terrain(page).scrollIntoViewIfNeeded(); await waitForMotion(page, "running");
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false);
    await page.locator(".year-panel").screenshot({ path: ".artifacts/overtime-terrain/mobile.png" });
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await waitForMotion(page, "paused"); assert(Math.abs(await clockChange(page)) < .01);
    await terrain(page).scrollIntoViewIfNeeded(); await waitForMotion(page, "running"); assert(await clockChange(page) > .1);
    await page.evaluate(() => { location.hash = "#home"; }); await waitForMotion(page, "paused"); assert(Math.abs(await clockChange(page)) < .01);
    await page.getByRole("link", { name: "加班清单", exact: true }).click(); await terrain(page).scrollIntoViewIfNeeded(); await waitForMotion(page, "running");
    assert.deepEqual(errors, []);
  } finally { await browser.close(); await f.close(); }
});
