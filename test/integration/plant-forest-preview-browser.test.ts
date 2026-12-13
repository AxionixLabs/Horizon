import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import test from "node:test";
import { chromium } from "playwright-core";
import { createServer } from "vite";

const executablePath = [chromium.executablePath(), "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "/usr/bin/chromium"].find(existsSync);

test("独立森林预览保留布局、雨后滞留、暂停与无障碍降级", { skip: !executablePath, timeout: 60000 }, async () => {
  const server = await createServer({ server: { host: "127.0.0.1", port: 0, strictPort: true }, clearScreen: false });
  try {
    await server.listen();
    const address = server.httpServer?.address();
    assert.ok(address && typeof address === "object");
    const browser = await chromium.launch({ headless: true, executablePath });
    try {
      const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: "no-preference" });
      const errors: string[] = []; page.on("pageerror", error => errors.push(error.message));
      await page.goto("http://127.0.0.1:" + address.port + "/management/forest-preview.html");
      const scene = page.locator(".plant-forest-scene");
      await scene.waitFor();
      await page.waitForFunction(() => document.querySelector(".plant-forest-scene")?.getAttribute("data-paused") === "false");
      await page.waitForFunction(() => document.querySelector(".plant-forest-scene")?.getAttribute("data-paint-status") === "ready");
      assert.equal(await scene.locator(".plant-forest-paint").count(),3);
      const bounds = await scene.boundingBox();
      const firefly = scene.locator(".plant-forest-light").first();
      assert.equal(await scene.locator(".plant-forest-light").count(), 44);
      assert.equal(await scene.locator(".plant-forest-rain").count(), 40);
      assert.equal(await page.locator(".forest-preview-sites").count(), 0);
      await mkdir(".artifacts/plant-forest", { recursive: true });
      await scene.screenshot({ path: ".artifacts/plant-forest/night.png" });
      await page.getByRole("button", { name: "晴昼", exact: true }).click();
      assert.equal(await firefly.evaluate(node => getComputedStyle(node).animationPlayState), "paused");
      await page.waitForTimeout(750);
      await scene.screenshot({ path: ".artifacts/plant-forest/day.png" });
      await page.getByRole("button", { name: "雨暮", exact: true }).click();
      assert.equal(await scene.getAttribute("data-wetting"), "true");
      const wet = scene.locator(":scope > ellipse.plant-forest-wet");
      await page.waitForTimeout(1800);
      const opacity = await wet.evaluate(node => Number(getComputedStyle(node).opacity));
      assert.ok(opacity > .5);
      await scene.screenshot({ path: ".artifacts/plant-forest/rain.png" });
      await page.getByRole("button", { name: "晴夜", exact: true }).click();
      assert.equal(await scene.getAttribute("data-wetting"), "false");
      assert.ok(await wet.evaluate(node => Number(getComputedStyle(node).opacity)) > .2, "雨停后不瞬间干燥");
      assert.equal(await scene.locator(".plant-forest-rain").first().evaluate(node => getComputedStyle(node).animationPlayState), "paused");
      assert.deepEqual(await scene.boundingBox(), bounds);
      await page.getByRole("checkbox", { name: "种植位置" }).check();
      assert.equal(await page.locator(".forest-preview-sites ellipse").count(), 6);
      assert.deepEqual(await page.locator(".forest-preview-sites").boundingBox(), bounds);
      await page.evaluate(() => { Object.defineProperty(document, "hidden", { configurable: true, value: true }); document.dispatchEvent(new Event("visibilitychange")); });
      await page.waitForFunction(() => document.querySelector(".plant-forest-scene")?.getAttribute("data-paused") === "true");
      assert.equal(await firefly.evaluate(node => getComputedStyle(node).animationPlayState), "paused");
      await page.evaluate(() => { Reflect.deleteProperty(document, "hidden"); document.dispatchEvent(new Event("visibilitychange")); });
      await page.waitForFunction(() => document.querySelector(".plant-forest-scene")?.getAttribute("data-paused") === "false");
      await page.emulateMedia({ reducedMotion: "reduce" });
      assert.equal(await firefly.evaluate(node => getComputedStyle(node).animationName), "none");
      await page.setViewportSize({ width: 390, height: 844 });
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      await page.screenshot({ path: ".artifacts/plant-forest/mobile.png" });
      await page.getByRole("button",{name:"幻光插画校对"}).click();
      await page.locator('[data-art-review="ready"]').waitFor();
      assert.equal(await page.locator(".forest-illustration-image").count(),1);
      assert.equal(await page.locator(".plant-forest-scene").count(),0);
      assert.equal(await page.locator(".forest-preview-sites ellipse").count(),6);
      const artBounds=await page.locator(".forest-illustration-image").boundingBox();
      assert.deepEqual(await page.locator(".forest-preview-sites").boundingBox(),artBounds);
      await page.locator(".forest-illustration-review input[type=file]").setInputFiles({name:"wrong.webp",mimeType:"image/webp",buffer:Buffer.from("wrong")});
      await page.locator('[data-art-review="error"]').waitFor();
      assert.equal(await page.locator(".forest-illustration-image").count(),0);
      await page.getByRole("button",{name:"幻光插画校对"}).click();
      await scene.waitFor();
      assert.deepEqual(errors, []);
      const fallback = await browser.newPage({ viewport: { width: 1200, height: 800 } });
      try {
        await fallback.route("**/paint/woodland.png*", route => route.abort());
        await fallback.goto("http://127.0.0.1:" + address.port + "/management/forest-preview.html");
        await fallback.waitForFunction(() => document.querySelector(".plant-forest-scene")?.getAttribute("data-paint-status") === "failed");
        const vector=fallback.locator(".plant-forest-scene");
        assert.equal(await vector.getAttribute("data-artwork"),"vector");
        assert.equal(await vector.locator(".plant-forest-paint").count(),0);
        assert.equal(await vector.locator(".plant-forest-light").count(),44);
        assert.equal(await vector.locator(".plant-forest-rain").count(),40);
      } finally { await fallback.close(); }
    } finally { await browser.close(); }
  } finally { await server.close(); }
});
