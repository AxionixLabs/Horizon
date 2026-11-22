import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { after, before, describe, it } from "node:test";
import { chromium, type Browser } from "playwright-core";
import { fulfillFrontend } from "../helpers/frontend-route.js";
import { InMemoryReleaseTestingRepository } from "../../src/release-testing/repository.js";
import { ReleaseTestingAmbiguousPersonnelError, ReleaseTestingService } from "../../src/release-testing/service.js";

const executablePath = [chromium.executablePath(), "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "C:/Program Files/Google/Chrome/Application/chrome.exe", "/usr/bin/chromium", "/usr/bin/google-chrome"].find(existsSync);

describe("React personnel settings", { skip: !executablePath }, () => {
  let browser: Browser;
  before(async () => { browser = await chromium.launch({ executablePath, headless: true }); });
  after(async () => { await browser?.close(); });

  async function fixture() {
    const repository = new InMemoryReleaseTestingRepository();
    const service = new ReleaseTestingService(repository, { resolveDingTalkUsers: async name => name === "林泽" ? [
      { userId: "fixture-qa", name, department: "质量中心", position: "测试工程师", jobNumber: "A001" },
      { userId: "fixture-dev", name, department: "研发中心", position: "后端工程师", jobNumber: "B002" },
    ] : [{ userId: `fixture-${name}`, name }] });
    await service.saveTargets([{ id: "home-ios", name: "Neewer Home", platform: "ios", kind: "app", enabled: true }]);
    await service.createPersonnel({ name: "林悦", role: "tester" });
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, reducedMotion: "reduce" });
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    const flags: { failWrite: boolean; failRead: boolean; gate?: Promise<void> } = { failWrite: false, failRead: false };
    const requests: Array<{ method: string; value?: Record<string, string> }> = [];
    const errors: string[] = [];
    let reads = 0;
    page.on("pageerror", error => errors.push(error.message));
    await context.route("**/*", async route => {
      if (await fulfillFrontend(route)) return;
      const request = route.request(), path = new URL(request.url()).pathname;
      if (path === "/api/v1/management/board") { reads++; return route.fulfill({ status: flags.failRead ? 503 : 200, json: flags.failRead ? { error: "刷新暂时失败" } : await service.board() }); }
      if (path.startsWith("/api/v1/management/personnel")) {
        const value = request.method() === "POST" ? request.postDataJSON() as { name: string; role: "tester" | "developer"; userId?: string } : undefined;
        requests.push({ method: request.method(), value });
        if (flags.gate) await flags.gate;
        if (flags.failWrite) return route.fulfill({ status: 503, json: { error: "人员服务暂时不可用" } });
        try {
          if (value) return route.fulfill({ status: 201, json: await service.createPersonnel(value) });
          await service.deletePersonnel(decodeURIComponent(path.split("/").at(-1)!));
          return route.fulfill({ json: { ok: true } });
        } catch (error) {
          return route.fulfill({ status: error instanceof ReleaseTestingAmbiguousPersonnelError ? 409 : 400, json: { error: error instanceof Error ? error.message : "请求失败", ...(error instanceof ReleaseTestingAmbiguousPersonnelError ? { candidates: error.candidates } : {}) } });
        }
      }
      return route.fulfill({ status: 404, json: { error: "未配置的隔离测试请求" } });
    });
    await page.goto("http://127.0.0.1/management#settings", { waitUntil: "networkidle" });
    await page.locator("#settings-personnel > summary").click();
    const submit = page.locator('#personnel-form button[type="submit"]');
    const waitIdle = () => page.waitForFunction(() => document.querySelector("#personnel-form")?.getAttribute("aria-busy") === "false");
    return { page, context, service, flags, requests, errors, submit, waitIdle, reads: () => reads };
  }

  it("preserves failed drafts, submits once, and keeps confirmed additions through refresh failure", async () => {
    const f = await fixture();
    try {
      const { page, flags, requests, service } = f;
      await page.locator("#personnel-name").fill("周宁");
      flags.failWrite = true;
      await f.submit.click(); await f.waitIdle();
      assert.equal(await page.locator("#personnel-name").inputValue(), "周宁");
      assert.equal((await service.listPersonnel()).length, 1);
      flags.failWrite = false; flags.failRead = true;
      let release!: () => void;
      flags.gate = new Promise<void>(resolve => { release = resolve; });
      await page.locator("#personnel-form").evaluate(form => { (form as HTMLFormElement).requestSubmit(); (form as HTMLFormElement).requestSubmit(); });
      await page.waitForFunction(() => (document.querySelector("#personnel-name") as HTMLInputElement).disabled);
      assert.equal(requests.length, 2, "one failed request and one pending retry");
      release(); await f.waitIdle();
      assert.equal(requests.length, 2);
      assert.equal(f.reads(), 2, "one initial load and one refresh after the confirmed write");
      assert.equal(await page.locator("#personnel-name").inputValue(), "");
      assert.match(await page.locator("#notice").innerText(), /已匹配.*刷新失败/);
      assert.equal(await page.locator(".personnel-row").count(), 2);
      const person = (await service.listPersonnel()).find(item => item.name === "周宁")!;
      await page.locator("#new-candidate").click();
      await page.locator("#candidate-owner-select .custom-select-trigger").click();
      assert.equal(await page.locator(`[data-person-id="${person.id}"]`).count(), 2, "new person available for owner and support without another write");
      assert.deepEqual(f.errors, []);
    } finally { await f.context.close(); }
  });

  it("invalidates changed-name or changed-role matches and retains the selected identity after save failure", async () => {
    const f = await fixture();
    try {
      const { page, flags, requests } = f;
      await page.locator("#personnel-name").fill("林泽");
      await f.submit.click(); await f.waitIdle();
      assert.equal(await page.locator("#personnel-match-confirm").isDisabled(), true);
      await page.locator("#personnel-form").evaluate(form => (form as HTMLFormElement).requestSubmit());
      assert.equal(requests.length, 1, "Enter without identity selection cannot repeat the lookup");
      await page.locator("#personnel-name").fill("林泽新");
      assert.equal(await page.locator("#personnel-match-picker").count(), 0);
      await page.locator("#personnel-name").fill("林泽");
      await f.submit.click(); await f.waitIdle();
      await page.locator("#personnel-role-select .custom-select-trigger").click();
      await page.locator('#personnel-role-options [data-value="developer"]').click();
      assert.equal(await page.locator("#personnel-match-picker").count(), 0);
      await f.submit.click(); await f.waitIdle();
      await page.locator("#personnel-match-select .custom-select-trigger").press("ArrowDown");
      await page.keyboard.press("ArrowDown"); await page.keyboard.press("Enter");
      assert.match(await page.locator("#personnel-match-preview").innerText(), /研发中心/);
      flags.failWrite = true;
      await page.locator("#personnel-match-confirm").click(); await f.waitIdle();
      assert.match(await page.locator("#personnel-match-preview").innerText(), /fixture-dev/);
      assert.equal(await page.locator("#personnel-name").inputValue(), "林泽");
      flags.failWrite = false;
      await page.locator("#personnel-match-confirm").click(); await f.waitIdle();
      assert.deepEqual(requests.at(-1)?.value, { name: "林泽", role: "developer", userId: "fixture-dev" });
      assert.equal(f.reads(), 2);
      assert.deepEqual(f.errors, []);
    } finally { await f.context.close(); }
  });

  it("keeps drafts and identity choices through navigation and refresh while dismissing hidden menus", async () => {
    const f = await fixture();
    try {
      const { page } = f;
      await page.locator("#personnel-name").fill("林泽");
      await f.submit.click(); await f.waitIdle();
      await page.locator("#personnel-match-select .custom-select-trigger").click();
      await page.locator('#personnel-match-options [data-value="fixture-dev"]').click();
      await page.locator("#personnel-name").evaluate(node => { node.setAttribute("data-identity", "preserved"); });
      await page.locator("#personnel-match-select .custom-select-trigger").click();
      await page.locator('.platform-sidebar a[href="#tasks"]').click();
      assert.equal(await page.locator(".select-popover:popover-open").count(), 0);
      await page.locator('.platform-sidebar a[href="#settings"]').click();
      await page.locator("#refresh").click();
      await page.waitForFunction(() => document.querySelector("#notice")?.textContent?.includes("任务列表已刷新"));
      assert.equal(f.reads(), 2);
      assert.equal(await page.locator("#personnel-name").getAttribute("data-identity"), "preserved");
      assert.equal(await page.locator("#personnel-name").inputValue(), "林泽");
      assert.match(await page.locator("#personnel-match-preview").innerText(), /研发中心/);
      for (const width of [1440, 390]) {
        await page.setViewportSize({ width, height: 900 });
        await page.locator("#personnel-match-select .custom-select-trigger").click();
        const option = page.locator('#personnel-match-options [data-value="fixture-dev"]');
        await option.click({ trial: true });
        assert.equal(await option.evaluate(node => { const box = node.getBoundingClientRect(); return box.left >= 0 && box.right <= innerWidth && box.bottom <= innerHeight; }), true);
        await page.keyboard.press("Escape");
        assert.equal(await page.locator("#personnel-match-options").isVisible(), false);
        assert.equal(await page.locator("#personnel-match-select .select-popover").getAttribute("inert"), "");
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      }
      await page.locator("#personnel-match-cancel").click();
      assert.equal(await page.locator("#personnel-name").inputValue(), "林泽");
      assert.equal(f.requests.length, 1);
      assert.deepEqual(f.errors, []);
    } finally { await f.context.close(); }
  });

  it("cancels deletion, preserves failed deletion, and removes a confirmed deletion even when refresh fails", async () => {
    const f = await fixture();
    try {
      const { page, flags } = f;
      await page.locator("[data-personnel-delete]").click();
      await page.locator("#confirm-cancel").click(); await f.waitIdle();
      assert.equal(f.requests.length, 0);
      flags.failWrite = true;
      await page.locator("[data-personnel-delete]").click();
      await page.locator("#confirm-accept").click(); await f.waitIdle();
      assert.equal(await page.locator(".personnel-row").count(), 1);
      flags.failWrite = false; flags.failRead = true;
      await page.locator("[data-personnel-delete]").click();
      await page.locator("#confirm-accept").click(); await f.waitIdle();
      assert.equal(await page.locator(".personnel-row").count(), 0);
      assert.match(await page.locator("#notice").innerText(), /已删除.*刷新失败/);
      assert.equal(f.reads(), 2);
      await page.locator("#new-candidate").click();
      await page.locator("#candidate-owner-select .custom-select-trigger").click();
      assert.equal(await page.locator("#candidate-owner-options [role=option]").count(), 0);
      assert.deepEqual(f.errors, []);
    } finally { await f.context.close(); }
  });
});
