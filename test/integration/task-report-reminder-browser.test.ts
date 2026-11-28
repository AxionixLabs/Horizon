import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import test from "node:test";
import { chromium } from "playwright-core";
import { ReleaseTestingService } from "../../src/release-testing/service.js";
import { fulfillFrontend } from "../helpers/frontend-route.js";
import { flowActor, releaseFlowHttp } from "../helpers/release-flow-http.js";
import { prepareTaskStage } from "../helpers/release-testing-fixture.js";

const executablePath = [chromium.executablePath(), "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "C:/Program Files/Google/Chrome/Application/chrome.exe", "/usr/bin/chromium"].find(existsSync);

test("report reminder survives reduced motion, hover and focus without shifting the task layout", { skip: !executablePath }, async () => {
  const f = await releaseFlowHttp();
  const browser = await chromium.launch({ executablePath, headless: true });
  try {
    const task = await f.create(undefined, "测试报告提醒验证");
    await prepareTaskStage(new ReleaseTestingService(f.repository), task.id, { progress: "install-running", progressStatus: "completed" });
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, reducedMotion: "reduce" });
    const page = await context.newPage();
    page.setDefaultTimeout(12000);
    const errors: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    await context.route("**/*", async route => {
      if (new URL(route.request().url()).pathname === "/api/v1/auth/me") {
        const user = flowActor();
        return route.fulfill({ json: { user, permissions: user.permissions, groups: [] } });
      }
      if (!await fulfillFrontend(route)) await route.continue();
    });
    const entry = page.locator("#task-report-entry");
    const open = async () => {
      const loaded = page.waitForResponse(response => response.url().includes("/test-reports/workspace/data"));
      if (page.url().startsWith(f.base)) await page.reload({ waitUntil: "networkidle" });
      else await page.goto(`${f.base}/management#tasks`, { waitUntil: "networkidle" });
      if (!await page.locator("#evidence-modal").isVisible()) await page.locator('[data-platform-focus="home-android"]').click();
      await loaded;
      await page.mouse.move(0, 0);
    };
    const layout = () => page.locator(".detail-header, #close-evidence, .detail-route, .detail-tabs").evaluateAll(nodes => nodes.map(el => {
      const { x, y, width, height } = el.getBoundingClientRect();
      return { x, y, width, height };
    }));
    const cue = () => entry.evaluate(el => {
      const style = getComputedStyle(el, "::after");
      return { animation: style.animationName, duration: parseFloat(style.animationDuration), iterations: style.animationIterationCount, state: style.animationPlayState, opacity: Number(style.opacity) };
    });
    const expectRunningCue = async () => {
      const value = await cue();
      assert.notEqual(value.animation, "none");
      assert.ok(value.duration >= 2, "global reduced-motion reset must not collapse the status cue to 0.01ms");
      assert.equal(value.iterations, "infinite");
      assert.equal(value.state, "running");
      await page.waitForFunction(opacity => Math.abs(Number(getComputedStyle(document.querySelector("#task-report-entry")!, "::after").opacity) - opacity) > .15, value.opacity);
    };
    await open();
    assert.equal(await entry.isDisabled(), true);
    assert.equal((await cue()).animation, "none");
    await f.advance(task.id); await open();
    await page.locator("#task-report-entry.is-actionable:enabled").waitFor();
    await mkdir(".artifacts/report-reminder", { recursive: true });
    for (const reducedMotion of ["reduce", "no-preference"] as const) {
      await page.emulateMedia({ reducedMotion });
      const before = await layout();
      await expectRunningCue();
      await entry.hover(); await expectRunningCue();
      await page.mouse.move(0, 0);
      await page.locator("#close-evidence").focus(); await page.keyboard.press("Shift+Tab");
      assert.equal(await entry.evaluate(el => el.matches(":focus-visible")), true);
      await expectRunningCue();
      assert.deepEqual(await layout(), before, "status animation leaves the header and navigation in place");
      if (reducedMotion === "reduce") {
        assert.deepEqual(await entry.evaluate(el => [getComputedStyle(el).transform, getComputedStyle(el.querySelector("svg")!).transform]), ["none", "none"]);
      }
      await page.locator("#close-evidence").focus();
      await page.screenshot({ path: `.artifacts/report-reminder/${reducedMotion}.png` });
    }
    await page.emulateMedia({ reducedMotion: "reduce" });
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 900 });
      await page.waitForFunction(value => innerWidth === value, width);
      await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
      const before = await layout();
      await expectRunningCue();
      assert.deepEqual(await layout(), before);
      assert.equal(await entry.evaluate(el => { const rect = el.getBoundingClientRect(); return rect.left >= 0 && rect.right <= innerWidth; }), true);
    }
    const report = await f.generate(task.id); await open();
    await page.locator("#task-report-entry.is-actionable:enabled").waitFor();
    await expectRunningCue();
    await f.submit(report.id); await f.sign(report.id, "root"); await open();
    await page.locator("#task-report-entry:enabled:not(.is-actionable)").waitFor();
    assert.equal((await cue()).animation, "none", "signed reports stop reminding without hiding the report entry");
    assert.deepEqual(errors, []);
  } finally {
    await browser.close(); await f.close();
  }
});
