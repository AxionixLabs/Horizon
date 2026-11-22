import assert from "node:assert/strict";
import { existsSync, mkdirSync } from "node:fs";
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
      ] : name === "不存在" ? [] : [{ userId: `fixture-${name}`, name, department: "质量中心", position: "测试工程师", jobNumber: "A003" }] });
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
        const value = request.method() === "POST" ? request.postDataJSON() as { name: string; role: "tester" | "developer"; userId?: string; department?: string; position?: string; jobNumber?: string } : undefined;
        requests.push({ method: request.method(), value });
        if (flags.gate) await flags.gate;
        if (flags.failWrite) return route.fulfill({ status: 503, json: { error: "人员服务暂时不可用" } });
        try {
          if (path.endsWith("/lookup")) return route.fulfill({ json: await service.lookupPersonnel(new URL(request.url()).searchParams.get("name")!) });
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
    const submit = page.locator("#personnel-query");
    const waitIdle = () => page.waitForFunction(() => document.querySelector(".personnel-list-column")?.getAttribute("aria-busy") === "false" && document.querySelector("#personnel-form")?.getAttribute("aria-busy") !== "true");
    return { page, context, service, flags, requests, errors, submit, waitIdle, reads: () => reads };
  }

  it("groups configured people by role and shows contact metadata inside collapsed cards", async () => {
    const f = await fixture();
    try {
      assert.equal(await f.page.locator(".personnel-group").count(), 1);
      assert.equal(await f.page.locator(".personnel-group").evaluate(node => (node as HTMLDetailsElement).open), false);
      assert.equal(await f.page.locator(".personnel-card-details").first().isVisible(), false);
      await f.page.locator(".personnel-group-summary").click();
      const card = f.page.locator(".personnel-card").first();
      assert.deepEqual(await card.locator("dt").allTextContents(), ["userid", "职位", "所属部门", "工号"]);
      assert.match(await card.innerText(), /fixture-林悦/);
      assert.match(await card.innerText(), /测试工程师/);
      assert.match(await card.innerText(), /质量中心/);
      assert.match(await card.innerText(), /A003/);
    } finally { await f.context.close(); }
  });

  it("queries without saving, preserves failures, and applies one confirmed addition despite refresh failure", async () => {
    const f = await fixture();
    try {
      const { page, flags, requests, service } = f;
      await page.locator("#personnel-add").click();
      await page.locator("#personnel-name").fill("周宁");
      flags.failWrite = true;
      await f.submit.click(); await f.waitIdle();
      assert.equal(await page.locator("#personnel-name").inputValue(), "周宁");
      assert.equal((await service.listPersonnel()).length, 1);
      assert.match(await page.locator(".personnel-form-error").innerText(), /暂时不可用/);
      flags.failWrite = false;
      await f.submit.click(); await f.waitIdle();
      assert.equal((await service.listPersonnel()).length, 1, "lookup must not add a unique match");
      assert.equal(await page.locator("#personnel-match-confirm").isEnabled(), true);
      flags.failRead = true;
      let release!: () => void;
      flags.gate = new Promise<void>(resolve => { release = resolve; });
      await page.locator("#personnel-form").evaluate(form => { (form as HTMLFormElement).requestSubmit(); (form as HTMLFormElement).requestSubmit(); });
      await page.waitForFunction(() => (document.querySelector("#personnel-name") as HTMLInputElement).disabled);
      assert.equal(requests.filter(value => value.method === "POST").length, 1);
      await page.keyboard.press("Escape");
      assert.equal(await page.locator("#personnel-add-modal").isVisible(), true, "saving cannot be dismissed");
      release();
      await page.locator("#personnel-add-modal").waitFor({ state: "detached" });
      await f.waitIdle();
      await page.waitForFunction(() => document.querySelector("#notice")?.textContent?.includes("刷新失败"));
      assert.equal(f.reads(), 2);
      assert.match(await page.locator("#notice").innerText(), /已新增.*刷新失败/);
      assert.equal(await page.locator(".personnel-row").count(), 2);
      assert.equal(await page.locator(".personnel-card[data-highlighted=true]").isVisible(), true);
      const person = (await service.listPersonnel()).find(item => item.name === "周宁")!;
      await page.locator("#new-candidate").click();
      await page.locator("#candidate-owner-select .custom-select-trigger").click();
      assert.equal(await page.locator(`[data-person-id="${person.id}"]`).count(), 2);
      assert.deepEqual(f.errors, []);
    } finally { await f.context.close(); }
  });

  it("requires a selected identity, clears changed queries, and retains selections on save failure", async () => {
    const f = await fixture();
    try {
      const { page, flags, requests } = f;
      await page.locator("#personnel-add").click();
      await page.locator("#personnel-name").fill("林泽");
      await f.submit.click(); await f.waitIdle();
      assert.equal(await page.locator("#personnel-match-confirm").isDisabled(), true);
      await page.locator("#personnel-form").evaluate(form => (form as HTMLFormElement).requestSubmit());
      assert.equal(requests.length, 1);
      await page.locator("#personnel-name").fill("林泽新");
      assert.equal(await page.locator("#personnel-match-picker").count(), 0);
      await page.locator("#personnel-name").fill("林泽");
      await f.submit.click(); await f.waitIdle();
      await page.locator("#personnel-role-select .custom-select-trigger").click();
      await page.locator('#personnel-role-options [data-value="developer"]').click();
      assert.equal(await page.locator("#personnel-match-picker").count(), 0);
      await f.submit.click(); await f.waitIdle();
      await page.locator('input[name="contact"][value="fixture-dev"]').check();
      flags.failWrite = true;
      await page.locator("#personnel-match-confirm").click(); await f.waitIdle();
      assert.equal(await page.locator('input[value="fixture-dev"]').isChecked(), true);
      assert.equal(await page.locator("#personnel-name").inputValue(), "林泽");
      flags.failWrite = false;
      await page.locator("#personnel-match-confirm").click();
      await page.locator("#personnel-add-modal").waitFor({ state: "detached" });
      await page.waitForFunction(() => document.querySelector("#notice")?.textContent?.includes("已新增"));
      assert.deepEqual(requests.at(-1)?.value, { name: "林泽", role: "developer", userId: "fixture-dev", department: "研发中心", position: "后端工程师", jobNumber: "B002" });
      assert.equal(f.reads(), 2);
      assert.deepEqual(f.errors, []);
    } finally { await f.context.close(); }
  });

  it("disables existing and missing contacts and closes through Escape, cancel and backdrop", async () => {
    const f = await fixture();
    try {
      const { page, service } = f;
      await page.locator("#personnel-add").click();
      assert.equal(await page.locator("#personnel-name").evaluate(node => node === document.activeElement), true);
      assert.equal(await page.locator("#app-shell").getAttribute("inert"), "");
      await page.locator("#personnel-name").fill("林悦");
      await f.submit.click(); await f.waitIdle();
      assert.match(await page.locator(".personnel-match-option").innerText(), /已添加/);
      assert.equal(await page.locator('input[name="contact"]').isDisabled(), true);
      assert.equal(await page.locator("#personnel-match-confirm").isDisabled(), true);
      await page.locator("#personnel-name").fill("不存在");
      await f.submit.click(); await f.waitIdle();
      assert.match(await page.locator(".personnel-query-empty").innerText(), /未找到/);
      assert.equal(await page.locator("#personnel-match-confirm").isDisabled(), true);
      await page.keyboard.press("Escape");
      assert.equal(await page.locator("#personnel-add-modal").count(), 0);
      assert.equal(await page.locator("#personnel-add").evaluate(node => node === document.activeElement), true);
      await page.locator("#personnel-add").click();
      await page.locator("#personnel-add-cancel").click();
      await page.locator("#personnel-add").click();
      await page.locator("#personnel-add-modal").click({ position: { x: 4, y: 4 } });
      assert.equal(await page.locator("#personnel-add-modal").count(), 0);
      assert.equal((await service.listPersonnel()).length, 1);
      assert.equal(await page.locator("#app-shell").getAttribute("inert"), null);
      assert.deepEqual(f.errors, []);
    } finally { await f.context.close(); }
  });

  it("uses the full section width and keeps the modal usable on desktop, tablet and mobile", async () => {
    const f = await fixture();
    try {
      const { page, service } = f;
      for (const name of ["周宁", "蒋芊", "陈一帆", "徐烈"]) await service.createPersonnel({ name, role: "tester" });
      await service.createPersonnel({ name: "王越", role: "developer" });
      await page.locator("#refresh").click();
      await page.waitForFunction(() => document.querySelectorAll(".personnel-card").length === 6);
      await page.getByRole("button", { name: "关闭提示", exact: true }).click();
      await page.locator("#settings-platform > summary").click();
      assert.equal(await page.locator('#settings-platform input[type="search"]').count(), 0);
      for (const viewport of [{ width: 1440, height: 1000 }, { width: 768, height: 900 }, { width: 390, height: 844 }, { width: 320, height: 568 }]) {
        await page.setViewportSize(viewport);
        await page.locator("#platform-add").click();
        await page.locator("#target-add-project").waitFor({ state: "visible" });
        await page.keyboard.press("Escape");
        await page.locator("[data-project-delete]").first().click({ trial: true });
        assert.equal(await page.locator("#settings-personnel #personnel-form").count(), 0);
        const section = await page.locator("#settings-personnel-body").boundingBox();
        const list = await page.locator(".personnel-list-column").boundingBox();
        assert.ok(section && list && Math.abs(section.width - list.width) < 2);
        await page.locator("#personnel-search").fill("周宁");
        assert.equal(await page.locator(".personnel-card").count(), 1);
        assert.equal(await page.locator(".personnel-card").isVisible(), true);
        await page.locator("#personnel-search").fill("");
        for (const group of await page.locator(".personnel-group").all()) if (!await group.evaluate(node => (node as HTMLDetailsElement).open)) await group.locator("summary").click();
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
        if (process.env.PERSONNEL_LAYOUT_CAPTURE === "1") {
          mkdirSync(".artifacts/personnel-layout", { recursive: true });
          await page.locator("#settings-platform").screenshot({ path: `.artifacts/personnel-layout/platform-${viewport.width}.png` });
          await page.locator("#settings-personnel").screenshot({ path: `.artifacts/personnel-layout/list-${viewport.width}.png` });
        }
        await page.locator("#personnel-add").click();
        await page.locator("#personnel-name").fill("林泽");
        await f.submit.click(); await f.waitIdle();
        await page.locator('input[value="fixture-dev"]').check();
        await page.locator(".personnel-match-option").last().scrollIntoViewIfNeeded();
        await page.locator("#personnel-match-confirm").click({ trial: true });
        const content = await page.locator(".personnel-add-content").boundingBox();
        const actions = await page.locator(".personnel-add-actions").boundingBox();
        assert.ok(content && actions && content.y + content.height <= actions.y + 1, "footer must not cover scrollable content");
        const bounds = await page.locator(".personnel-add-dialog").boundingBox();
        assert.ok(bounds && bounds.x >= 0 && bounds.x + bounds.width <= viewport.width && bounds.y >= 0 && bounds.y + bounds.height <= viewport.height + 1);
        assert.ok(await page.locator(".personnel-add-dialog").evaluate(node => node.scrollWidth <= node.clientWidth));
        if (process.env.PERSONNEL_LAYOUT_CAPTURE === "1") await page.screenshot({ path: `.artifacts/personnel-layout/dialog-${viewport.width}.png` });
        await page.keyboard.press("Escape");
      }
      assert.deepEqual(f.errors, []);
    } finally { await f.context.close(); }
  });

  it("cancels deletion, preserves failed deletion, and removes a confirmed deletion even when refresh fails", async () => {
    const f = await fixture();
    try {
      const { page, flags } = f;
      await page.locator(".personnel-group-summary").click();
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
