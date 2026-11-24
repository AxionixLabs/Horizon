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
import { PROJECT_LOGO_CONFIG } from "../../src/release-testing/project-logos.js";
import { qaAppConfig } from "../helpers/qa-snapshot-fixture.js";
import { listenForBrowser } from "../helpers/browser-server.js";

const executablePath = [chromium.executablePath(), "C:/Program Files/Google/Chrome/Application/chrome.exe", "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "/usr/bin/chromium", "/usr/bin/google-chrome"].find(existsSync);
describe("React platform settings", { skip: !executablePath }, () => {
  let browser: Browser;
  before(async () => { browser = await chromium.launch({ headless: true, executablePath }); });
  after(async () => { await browser?.close(); });
  async function fixture(width = 1440) {
    const repository = new InMemoryReleaseTestingRepository(), service = new ReleaseTestingService(repository);
    await service.saveTargets([
      { id: "home-ios", name: "Neewer Home", platform: "ios", kind: "app", enabled: true },
      { id: "home-android", name: "Neewer Home", platform: "android", kind: "app", enabled: true },
      { id: "studio-windows", name: "Neewer Studio", platform: "windows", kind: "pc", enabled: true },
    ]);
    const app = createRelayApplication([createManagementUiModule(), createReleaseTestingModule(repository)]), server = createRelayServer(qaAppConfig, app);
    const base = await listenForBrowser(server), context = await browser.newContext({ viewport: { width, height: 1000 }, reducedMotion: "reduce" });
    const page = await context.newPage(); page.setDefaultTimeout(8000);
    const errors: string[] = [], writes: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    page.on("request", request => { if (request.method() !== "GET") writes.push(request.method() + " " + new URL(request.url()).pathname); });
    await page.goto(base + "/management#settings", { waitUntil: "networkidle" });
    await page.locator("#settings-platform > summary").click();
    return { page, base, context, service, errors, writes, async close() { await context.close(); server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); await app.dispose(); } };
  }

  it("persists independent project and platform drags, rejects cross-project drops and preserves focused DOM", async () => {
    const f = await fixture();
    try {
      const { page, service } = f;
      await page.locator('[data-group-drag="Neewer Studio"]').dragTo(page.locator('[data-group-drag="Neewer Home"]'));
      await page.waitForFunction(() => document.querySelector("[data-group-drag]")?.getAttribute("data-group-drag") === "Neewer Studio");
      assert.equal((await service.board()).projects[0]?.name, "Neewer Studio");
      await page.locator('[data-target-drag="home-android"]').dragTo(page.locator('[data-target-drag="home-ios"]'));
      await page.waitForFunction(() => document.querySelector('[data-group-drag="Neewer Home"] [data-target-drag]')?.getAttribute("data-target-drag") === "home-android");
      const saved = (await service.board()).targets.map(item => item.id), count = f.writes.length;
      await page.locator('[data-target-drag="home-ios"]').dragTo(page.locator('[data-target-drag="studio-windows"]'));
      assert.equal(f.writes.length, count); assert.deepEqual((await service.board()).targets.map(item => item.id), saved);
      const grip = page.locator('[data-target-drag="home-ios"] .target-chip-grip');
      await grip.focus(); await grip.press("Alt+ArrowUp");
      await page.waitForFunction(() => document.querySelector('[data-group-drag="Neewer Home"] [data-target-drag]')?.getAttribute("data-target-drag") === "home-ios");
      assert.equal(await grip.evaluate(node => document.activeElement === node), true);
      await page.reload({ waitUntil: "networkidle" });
      assert.equal(await page.locator("[data-group-drag]").first().getAttribute("data-group-drag"), "Neewer Studio");
      assert.equal(await page.locator('[data-group-drag="Neewer Home"] [data-target-drag]').first().getAttribute("data-target-drag"), "home-ios");
      assert.deepEqual(f.errors, []);
    } finally { await f.close(); }
  });

  it("adds platforms to renamed projects, prevents duplicates and supports free project names and guarded deletion", async () => {
    const f = await fixture();
    try {
      const { page, service } = f, home = (await service.board()).projects.find(item => item.name === "Neewer Home")!;
      await page.locator(`[data-project-rename="${home.id}"]`).click();
      await page.getByLabel("输入项目名称").fill("Home <新名称>"); await page.getByLabel("输入项目名称").press("Enter");
      await page.locator('[data-group-add="Home <新名称>"]').click();
      assert.equal(await page.locator("#target-add-project").isDisabled(), true);
      await page.locator("#target-add-submit").click();
      await page.getByText("该项目已包含此平台", { exact: true }).waitFor();
      assert.equal(await page.locator("#target-add-modal").isVisible(), true);
      await page.locator("#target-add-platform-select .custom-select-trigger").click();
      await page.getByRole("option", { name: "HarmonyOS", exact: true }).click();
      await page.locator("#target-add-submit").click(); await page.locator("#target-add-modal").waitFor({ state: "hidden" });
      assert.equal((await service.board()).projects.length, 2);
      assert.equal((await service.board()).targets.find(item => item.platform === "harmonyos")?.name, "Neewer Home");
      await page.locator("#settings-platform > summary").click();
      await page.locator("#platform-add").click(); await page.locator("#target-add-project").fill("自定义项目");
      await page.locator("#target-add-submit").click(); await page.locator('[data-group-add="自定义项目"]').waitFor();
      const custom = (await service.board()).projects.find(item => item.name === "自定义项目")!;
      await page.locator(`[data-project-delete="${custom.id}"]`).click(); await page.locator("#confirm-cancel").click();
      assert.equal((await service.board()).projects.length, 3);
      await page.locator(`[data-project-delete="${custom.id}"]`).click(); await page.locator("#confirm-accept").click();
      await page.locator('[data-group-drag="自定义项目"]').waitFor({ state: "detached" });
      await service.createCandidate({ projectId: home.id, title: "项目删除保护", owner: "主责", linkedTargets: home.targets });
      await page.locator(`[data-project-delete="${home.id}"]`).click(); await page.locator("#confirm-accept").click();
      await page.locator("#notice").filter({ hasText: /任务/ }).waitFor();
      assert.ok((await service.board()).projects.some(item => item.id === home.id));
      assert.deepEqual(f.errors, []);
    } finally { await f.close(); }
  });

  it("keeps failed drafts, serializes writes and does not resubmit a confirmed save after refresh failure", async () => {
    const f = await fixture();
    try {
      const { page, service } = f;
      let failWrite = true, failRead = false, writes = 0;
      await page.route("**/api/v1/management/targets", async route => {
        if (route.request().method() !== "PATCH") return route.continue();
        writes++;
        if (failWrite) return route.fulfill({ status: 503, json: { error: "暂时无法保存" } });
        const response = await route.fetch(); failRead = true; await route.fulfill({ response });
      });
      await page.route("**/api/v1/management/board", route => failRead ? route.fulfill({ status: 503, json: { error: "暂时无法刷新" } }) : route.continue());
      await page.locator("#platform-add").click(); await page.locator("#target-add-project").fill("待保存的项目");
      await page.locator("#target-add-submit").click(); await page.getByText("暂时无法保存", { exact: true }).waitFor();
      assert.equal(await page.locator("#target-add-project").inputValue(), "待保存的项目");
      failWrite = false;
      await page.locator("#target-add-submit").evaluate((button: HTMLButtonElement) => { button.click(); button.click(); });
      await page.locator("#target-add-modal").waitFor({ state: "hidden" });
      assert.equal(writes, 2); assert.equal((await service.board()).projects.filter(item => item.name === "待保存的项目").length, 1);
      await page.locator("#notice").filter({ hasText: /已新增.*刷新失败/ }).waitFor();
      failRead = false; await page.unroute("**/api/v1/management/targets");
      await page.locator("#refresh").click(); await page.locator('[data-group-add="待保存的项目"]').waitFor();
      assert.deepEqual(f.errors, []);
    } finally { await f.close(); }
  });

  it("validates and crops logos, restores the original and never saves cancellation on narrow screens", async () => {
    const f = await fixture(390);
    try {
      const { page, service } = f, home = (await service.board()).projects.find(item => item.name === "Neewer Home")!;
      await page.locator('[data-group-logo="Neewer Home"]').click();
      await page.locator("#target-add-logo").setInputFiles({ name: "not-image.txt", mimeType: "text/plain", buffer: Buffer.from("invalid") });
      await page.locator("#notice").filter({ hasText: /512 KB/ }).waitFor();
      const png = await page.evaluate(() => { const c = document.createElement("canvas"); c.width = 400; c.height = 180; const x = c.getContext("2d")!; x.fillStyle = "#208c99"; x.fillRect(0, 0, 400, 180); return c.toDataURL(); });
      await page.locator("#target-add-logo").setInputFiles({ name: "logo.png", mimeType: "image/png", buffer: Buffer.from(png.split(",")[1]!, "base64") });
      const crop = page.locator("#target-add-logo-crop"); await crop.waitFor();
      await crop.focus(); await crop.press("ArrowRight"); await crop.press("Shift+ArrowDown");
      const frame = await page.locator(".target-logo-editor-dialog").boundingBox();
      assert.ok(frame && frame.x >= 0 && frame.x + frame.width <= 390 && frame.y + frame.height <= 1000);
      await page.getByRole("button", { name: "保存", exact: true }).click(); await page.locator("#target-logo-editor-modal").waitFor({ state: "hidden" });
      const saved = (await service.board()).projects.find(item => item.id === home.id)!.logoDataUrl;
      assert.match(saved, /^data:image\/jpeg;base64,/);
      await page.locator('[data-group-logo="Neewer Home"]').click();
      await page.locator("#target-add-logo-clear").click(); await page.locator("#target-add-logo-restore").click();
      await page.getByRole("button", { name: "保存", exact: true }).click(); await page.locator("#target-logo-editor-modal").waitFor({ state: "hidden" });
      assert.equal((await service.board()).projects.find(item => item.id === home.id)!.logoDataUrl, saved);
      await page.locator('[data-group-logo="Neewer Home"]').click(); await page.locator("#target-add-logo-clear").click(); await page.getByRole("button", { name: "取消", exact: true }).click();
      assert.equal((await service.board()).projects.find(item => item.id === home.id)!.logoDataUrl, saved);
      await page.locator('[data-group-logo="Neewer Home"]').click(); await page.locator("#target-add-logo-clear").click(); await page.getByRole("button", { name: "保存", exact: true }).click(); await page.locator("#target-logo-editor-modal").waitFor({ state: "hidden" });
      assert.equal((await service.board()).projects.find(item => item.id === home.id)!.logoDataUrl, PROJECT_LOGO_CONFIG.generic);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth), false);
      assert.deepEqual(f.errors, []);
    } finally { await f.close(); }
  });
});
