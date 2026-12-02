import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { after, before, describe, it } from "node:test";
import { chromium, type Browser } from "playwright-core";
import { createRelayApplication } from "../../src/application.js";
import { createRelayServer } from "../helpers/authenticated-server.js";
import { createManagementUiModule } from "../../src/management-ui/module.js";
import { createReleaseTestingModule } from "../../src/release-testing/module.js";
import { InMemoryReleaseTestingRepository } from "../../src/release-testing/repository.js";
import { ReleaseTestingService } from "../../src/release-testing/service.js";
import { qaAppConfig } from "../helpers/qa-snapshot-fixture.js";
import { listenForBrowser } from "../helpers/browser-server.js";

const executablePath = [chromium.executablePath(), "C:/Program Files/Google/Chrome/Application/chrome.exe", "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "/usr/bin/chromium", "/usr/bin/google-chrome"].find(existsSync);

describe("React compatibility matrix settings", { skip: !executablePath }, () => {
  let browser: Browser;
  before(async () => { browser = await chromium.launch({ headless: true, executablePath }); });
  after(async () => { await browser?.close(); });

  it("shows official version resources and supports enablement toggles without edit controls", async () => {
    const repository = new InMemoryReleaseTestingRepository();
    const service = new ReleaseTestingService(repository);
    const matrix = await repository.listCompatibilityMatrix();
    matrix.find(system => system.id === "android")!.versions.reverse();
    await repository.saveCompatibilityMatrix(matrix);
    await service.saveTargets([{ id: "android", name: "顺序验证", platform: "android", kind: "app", enabled: true }]);
    const project = (await service.board()).projects[0]!;
    await service.createCandidate({ projectId: project.id, title: "兼容版本顺序验证", owner: "测试人员", linkedTargets: ["android"] });
    const app = createRelayApplication([createManagementUiModule(), createReleaseTestingModule(repository)]);
    const server = createRelayServer(qaAppConfig, app);
    const base = await listenForBrowser(server);
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, reducedMotion: "reduce" });
    const page = await context.newPage();
    const errors: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    try {
      await page.goto(base + "/management#settings", { waitUntil: "networkidle" });
      await page.locator("#settings-compatibility > summary").click();
      const ios = page.locator('[data-compatibility-system="ios"]');
      await ios.waitFor();
      const androidVersions = ["10", "11", "12", "13", "14", "15", "16", "17"];
      assert.deepEqual(await page.locator('[data-compatibility-system="android"] [data-compatibility-version]').evaluateAll(nodes => nodes.map(node => node.getAttribute("data-compatibility-version"))), androidVersions);
      assert.equal(await ios.locator(".compatibility-version").count(), 6);
      assert.ok(await ios.locator(".compatibility-version-logo img").count() >= 4);
      const browsers = page.locator('[data-compatibility-system="browser"]');
      assert.deepEqual(await page.locator(".compatibility-group-head h3").allTextContents(), ["移动端", "平板端", "桌面端", "浏览器"]);
      assert.deepEqual(await page.locator('[aria-labelledby="compatibility-desktop"] [data-compatibility-system]').evaluateAll(nodes => nodes.map(node => node.getAttribute("data-compatibility-system"))), ["macos", "windows"]);
      assert.equal(await page.locator('[aria-labelledby="compatibility-browser"] .compatibility-group-head > span').innerText(), "4 个浏览器");
      assert.equal(await page.locator('[aria-labelledby="compatibility-browser"] [data-compatibility-system]').count(), 1);
      assert.equal((await browsers.boundingBox())!.width, (await ios.boundingBox())!.width, "browser card follows the same columns as OS cards");
      assert.deepEqual(await browsers.locator('[data-compatibility-version]').evaluateAll(nodes => nodes.map(node => node.getAttribute('data-compatibility-version'))), ['Chrome', 'Edge', 'Safari', 'Firefox']);
      assert(await browsers.locator('.compatibility-version-logo img').evaluateAll(nodes => nodes.length === 4 && nodes.every(node => (node as HTMLImageElement).complete && (node as HTMLImageElement).naturalWidth > 0)));
      await browsers.screenshot({ path: '.artifacts/erp-browsers/matrix-desktop.png' });
      await page.evaluate(() => document.documentElement.dataset.theme = 'ocean');
      await browsers.screenshot({ path: '.artifacts/erp-browsers/matrix-dark.png' });
      await page.evaluate(() => document.documentElement.dataset.theme = 'blueprint');
      await page.screenshot({ path: ".artifacts/compatibility-settings-desktop.png", fullPage: true });

      assert.equal(await page.locator(".compatibility-add, .compatibility-version-edit, .compatibility-version-remove, input[type=file]").count(), 0);
      assert.equal(await page.locator('[aria-labelledby="compatibility-tablet"]').count(), 1);
      await page.setViewportSize({ width: 390, height: 1000 });
      await browsers.screenshot({ path: '.artifacts/erp-browsers/matrix-mobile.png' });
      await page.screenshot({ path: ".artifacts/compatibility-settings-mobile.png", fullPage: true });
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth), false);
      for (const width of [2048, 1000, 768, 320]) {
        await page.setViewportSize({ width, height: 1000 });
        await browsers.screenshot({ path: `.artifacts/erp-browsers/matrix-${width}.png` });
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
        assert(await page.locator(".compatibility-card, .compatibility-version").evaluateAll(nodes => nodes.every(node => node.scrollWidth <= node.clientWidth + 1)), "cards and browser choices remain unclipped");
        assert((await browsers.locator(".compatibility-version").first().boundingBox())!.width < 180, "browser choices do not stretch across large empty cells");
      }
      await page.setViewportSize({ width: 1440, height: 1000 });
      const firefox = browsers.getByRole('button', { name: '停用 浏览器 Firefox', exact: true });
      await firefox.click();
      await browsers.getByRole('button', { name: '启用 浏览器 Firefox', exact: true }).waitFor();
      assert.equal((await service.listCompatibilityMatrix()).find(system => system.id === 'browser')?.versions.find(version => version.label === 'Firefox')?.enabled, false);
      const version17 = ios.locator('[data-compatibility-version="17"] .compatibility-version-main');
      await version17.click();
      await page.waitForTimeout(80);
      assert.equal((await service.listCompatibilityMatrix()).find(system => system.id === "ios")?.versions.find(version => version.label === "17")?.enabled, false);
      await version17.click();
      await page.waitForTimeout(80);
      assert.equal((await service.listCompatibilityMatrix()).find(system => system.id === "ios")?.versions.find(version => version.label === "17")?.enabled, true);
      const systemToggle = ios.locator(".compatibility-toggle");
      let releasePatch!: () => void;
      const patchPending = new Promise<void>(resolve => { releasePatch = resolve; });
      await page.route("**/api/v1/management/compatibility-matrix", async route => { await patchPending; await route.continue(); });
      const otherSystemToggle = page.locator('[data-compatibility-system="android"] .compatibility-toggle');
      const pendingClick = systemToggle.click();
      await page.waitForTimeout(30);
      assert.equal(await otherSystemToggle.isDisabled(), false, "a pending toggle must not disable every compatibility button");
      releasePatch();
      await pendingClick;
      await page.unroute("**/api/v1/management/compatibility-matrix");
      await page.waitForTimeout(80);
      assert.equal((await service.listCompatibilityMatrix()).find(system => system.id === "ios")?.enabled, false);
      assert.equal(await ios.evaluate(element => element.classList.contains("is-disabled")), true);
      await systemToggle.click();
      await page.waitForTimeout(80);
      assert.equal((await service.listCompatibilityMatrix()).find(system => system.id === "ios")?.enabled, true);

      await page.goto(base + "/management#tasks", { waitUntil: "networkidle" });
      await page.locator('[data-platform-focus="android"]').click();
      await page.locator('[data-detail-tab="plan"]').click();
      assert.deepEqual(await page.locator('.detail-compatibility-option input').evaluateAll(nodes => nodes.map(node => node.getAttribute("data-version"))), androidVersions.map(version => `android-${version}`));
      assert.deepEqual(errors, []);
    } finally {
      await context.close(); server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); await app.dispose();
    }
  });
});
