import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { after, before, describe, it } from "node:test";
import { chromium, type Browser, type Page } from "playwright-core";
import { PLATFORM_DEFINITIONS } from "../../src/release-testing/catalog.js";
import { renderReleaseTestingPage } from "../../src/release-testing/page.js";
import { InMemoryReleaseTestingRepository } from "../../src/release-testing/repository.js";
import { ReleaseTestingService } from "../../src/release-testing/service.js";

// These tests use a local installed browser and intercepted HTTP only. Environments
// without a browser still run the page/script boundary tests in the unit suite.
const executablePath = [chromium.executablePath(), "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "/usr/bin/chromium", "/usr/bin/google-chrome"].find(existsSync);

describe("task detail browser behavior", { skip: !executablePath }, () => {
  let browser: Browser;
  before(async () => { browser = await chromium.launch({ executablePath, headless: true }); });
  after(async () => { await browser?.close(); });

  async function fixture() {
    const repository = new InMemoryReleaseTestingRepository();
    const service = new ReleaseTestingService(repository);
    const targets = PLATFORM_DEFINITIONS.filter(platform => platform.id !== "custom").map(platform => ({ id: `studio-${platform.id}`, name: "Neewer Studio", kind: platform.kind, platform: platform.id, enabled: true }));
    await repository.saveTargets([...targets, { id: "other-project", name: "Neewer Home", kind: "pc", platform: "windows", enabled: true }]);
    const project = await service.createProject({ name: "Neewer Studio", owner: "测试人员", targets: targets.map(target => target.id) });
    const task = await service.createCandidate({ projectId: project.id, title: "连接稳定性与多平台回归", owner: "测试人员", linkedTargets: project.targets, testSupports: ["协同人员"], developers: ["研发人员"] });
    task.currentProgress = "test-running";
    task.checkpoints["to-submit"].status = "passed";
    task.checkpoints["test-ready"].status = "passed";
    await repository.saveCandidate(task);
    const board = await service.board();
    board.evidence = Array.from({ length: 20 }, (_, index) => ({ id: `record-${index}`, candidateId: task.id, kind: "log", title: `设备回归记录 ${index + 1}`, stage: "test-running", createdAt: "2026-11-20T03:00:00Z" }));
    board.attachments = Array.from({ length: 17 }, (_, index) => ({ id: `file-${index}`, candidateId: task.id, fileName: `提测单-${index + 1}.pdf`, mediaType: "application/pdf", size: 2048, createdAt: "2026-11-20T03:00:00Z" }));
    const flags = { failWrite: false, failRead: false };
    const writes: Array<Record<string, unknown>> = [];
    const advances: string[] = [];
    const context = await browser.newContext({ viewport: { width: 1366, height: 768 }, locale: "zh-CN", reducedMotion: "reduce" });
    const page = await context.newPage();
    const errors: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    await context.route("**/*", async route => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      if (path === "/management") return route.fulfill({ contentType: "text/html; charset=utf-8", body: renderReleaseTestingPage(board, "detail-test"), headers: { "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-detail-test'; img-src data:; connect-src 'self'" } });
      if (path === "/api/v1/management/board") return route.fulfill({ status: flags.failRead ? 503 : 200, json: flags.failRead ? { error: "列表暂不可用" } : board });
      if (request.method() === "PATCH" && path === `/api/v1/management/tasks/${task.id}`) {
        const value = request.postDataJSON() as Record<string, unknown>;
        writes.push(value);
        if (flags.failWrite) return route.fulfill({ status: 503, json: { error: "保存失败，请重试" } });
        const updated = await service.updateCandidate(task.id, value);
        board.candidates = [updated];
        return route.fulfill({ json: updated });
      }
      if (request.method() === "POST" && path.endsWith("/attachment")) {
        assert.match(request.postData() || "", /draft\.pdf/);
        board.attachments.push({ id: "uploaded", candidateId: task.id, fileName: "draft.pdf", mediaType: "application/pdf", size: 5, createdAt: "2026-11-20T03:00:00Z" });
        return route.fulfill({ json: board.candidates[0] });
      }
      if (request.method() === "POST" && path === `/api/v1/management/tasks/${task.id}/advance`) {
        advances.push(task.id);
        const updated = await service.advanceCandidate(task.id, {});
        board.candidates = [updated];
        return route.fulfill({ json: updated });
      }
      return route.fulfill({ status: 404, json: { error: "未配置的测试请求" } });
    });
    await page.goto("http://127.0.0.1/management", { waitUntil: "networkidle" });
    await page.locator("[data-task-open]").first().click();
    await page.locator("#evidence-modal").waitFor({ state: "visible" });
    return { page, context, board, flags, writes, advances, errors };
  }

  async function refresh(page: Page) {
    await Promise.all([
      page.waitForResponse(response => response.url().endsWith("/api/v1/management/board")),
      page.evaluate(() => window.dispatchEvent(new Event("relayhub:settings-saved"))),
    ]);
  }

  async function stableFrame(page: Page) {
    return page.evaluate(() => {
      const dialog = document.querySelector(".evidence-dialog")!.getBoundingClientRect();
      const footer = document.querySelector(".detail-footer")!.getBoundingClientRect();
      return { x: dialog.x, y: dialog.y, width: dialog.width, height: dialog.height, footerTop: footer.top };
    });
  }

  it("preserves scoped platform choices, drafts, focus and pending files through refresh and failed saves", async () => {
    const { page, context, flags, writes, errors } = await fixture();
    try {
      assert.equal(await page.locator("#detail-apps input:checked").count(), 7);
      assert.equal(await page.locator('#detail-apps input[value="other-project"]').count(), 0);
      const frame = await stableFrame(page);
      await page.locator("#task-progress-status-select .custom-select-trigger").click();
      await page.locator('#task-progress-status-select [data-value="blocked"]').click();
      await page.locator("#task-blockers").fill("网络中断；等待设备");
      await page.locator("#task-blockers").evaluate(element => { element.dataset.mountMarker = "original"; });
      await page.locator('#detail-apps input[value="studio-ios"]').uncheck();
      await page.locator('[data-detail-tab="files"]').click();
      await page.locator("#task-attachment").setInputFiles({ name: "draft.pdf", mimeType: "application/pdf", buffer: Buffer.from("draft") });
      await page.locator("#task-blockers").focus();
      await refresh(page);
      assert.equal(await page.locator("#task-blockers").inputValue(), "网络中断；等待设备");
      assert.equal(await page.locator("#task-blockers").getAttribute("data-mount-marker"), "original");
      assert.equal(await page.evaluate(() => document.activeElement?.id), "task-blockers");
      assert.equal(await page.locator("#detail-apps input:checked").count(), 6);
      assert.equal(await page.locator("#task-attachment").evaluate((input: HTMLInputElement) => input.files?.[0]?.name), "draft.pdf");
      assert.equal(await page.locator("#advance-stage").isDisabled(), true);
      flags.failWrite = true;
      await page.locator("#save-state").click();
      await page.waitForFunction(() => document.querySelector("#detail-feedback")?.textContent === "保存失败，请重试");
      assert.equal(await page.locator("#save-state").isEnabled(), true);
      assert.equal(await page.locator("#task-blockers").inputValue(), "网络中断；等待设备");
      flags.failWrite = false;
      await page.locator("#save-state").click();
      await page.waitForFunction(() => document.querySelector("#detail-feedback")?.textContent === "任务状态已保存");
      assert.equal(writes.length, 2);
      assert.deepEqual(writes[1]?.blockers, ["网络中断", "等待设备"]);
      assert.equal(writes[1]?.progressStatus, "blocked");
      assert.equal((writes[1]?.linkedTargets as string[]).length, 6);
      assert.equal(await page.locator("#save-state").isDisabled(), true);
      assert.equal(await page.locator("#task-attachment").evaluate((input: HTMLInputElement) => input.files?.[0]?.name), "draft.pdf");
      assert.deepEqual(await stableFrame(page), frame);
      await page.locator("#upload-attachment").click();
      await page.waitForFunction(() => document.querySelector("#detail-feedback")?.textContent === "提测单已上传");
      assert.equal(await page.locator("#detail-file-count").textContent(), "18");
      assert.deepEqual(errors, []);
    } finally { await context.close(); }
  });

  it("shows seven records or six files with pagination pinned to the bottom across full, short and empty pages", async () => {
    const { page, context, board, errors } = await fixture();
    try {
      assert.equal(await page.locator("#detail-record-count").textContent(), "23");
      for (const viewport of [{ width: 1366, height: 768 }, { width: 1440, height: 900 }, { width: 390, height: 844 }]) {
        await page.setViewportSize(viewport);
        if (viewport.width < 900) await page.locator('[data-detail-tab="execute"]').click();
        const frame = await stableFrame(page);
        let pagerTop: number | undefined;
        for (const kind of ["records", "files"] as const) {
          await page.locator(`[data-detail-tab="${kind}"]`).click();
          const previous = page.locator(`[data-detail-list="${kind}"][data-detail-page="-1"]`);
          const next = page.locator(`[data-detail-list="${kind}"][data-detail-page="1"]`);
          while (await previous.isEnabled()) await previous.click();
          assert.equal(await page.locator(`#detail-${kind} .detail-record`).count(), kind === "records" ? 7 : 6);
          const titles: string[] = [];
          while (true) {
            const dimensions = await page.locator("#stream-body").evaluate(element => ({ height: element.clientHeight, content: element.scrollHeight, width: element.clientWidth, contentWidth: element.scrollWidth }));
            assert.ok(dimensions.content <= dimensions.height + 1, JSON.stringify({ viewport, kind, dimensions }));
            assert.ok(dimensions.contentWidth <= dimensions.width + 1);
            const pager = await previous.locator("..").boundingBox();
            assert.ok(pager);
            pagerTop ??= pager.y;
            assert.equal(pager.y, pagerTop, "pagination must not move between pages or tabs");
            const bottomGap = frame.footerTop - pager.y - pager.height;
            assert.ok(bottomGap >= 12 && bottomGap <= 17, JSON.stringify({ viewport, kind, bottomGap }));
            const lastRow = await page.locator(`#detail-${kind} .detail-record`).last().boundingBox();
            assert.ok(lastRow && lastRow.y + lastRow.height <= pager.y - 8);
            titles.push(...await page.locator(`#detail-${kind} .detail-record ${kind === "records" ? "strong" : "a"}`).allTextContents());
            assert.deepEqual(await stableFrame(page), frame);
            if (await next.isDisabled()) break;
            await next.click();
          }
          assert.equal(new Set(titles).size, kind === "records" ? 23 : 17);
          assert.ok(titles.includes(kind === "records" ? "设备回归记录 20" : "提测单-17.pdf"));
        }
      }
      const pager = await page.locator("#detail-file-panel .detail-pager").boundingBox();
      board.attachments = [];
      await refresh(page);
      assert.equal(await page.locator("#detail-files .detail-empty").isVisible(), true);
      assert.deepEqual(await page.locator("#detail-file-panel .detail-pager").boundingBox(), pager);
      assert.equal(await page.locator('[aria-label="下一页提测单"]').isDisabled(), true);
      assert.deepEqual(errors, []);
    } finally { await context.close(); }
  });

  it("reports a successful save separately from refresh failure and protects unsaved changes on Escape", async () => {
    const { page, context, flags, writes, errors } = await fixture();
    try {
      await page.locator("#task-blockers").fill("需要保留的说明");
      await page.keyboard.press("Escape");
      await page.locator("#confirm").waitFor({ state: "visible" });
      await page.locator("#confirm-cancel").click();
      assert.equal(await page.locator("#task-blockers").inputValue(), "需要保留的说明");
      flags.failRead = true;
      await page.locator("#save-state").click();
      await page.waitForFunction(() => document.querySelector("#detail-feedback")?.textContent?.includes("任务状态已保存，列表刷新失败"));
      assert.equal(writes.length, 1);
      assert.equal(await page.locator("#save-state").isDisabled(), true);
      await page.keyboard.press("Escape");
      await page.locator("#evidence-modal").waitFor({ state: "hidden" });
      assert.equal(await page.evaluate(() => document.body.classList.contains("task-detail-open")), false);
      assert.equal(await page.locator("#app-shell").evaluate((element: HTMLElement) => element.inert), false);
      assert.deepEqual(errors, []);
    } finally { await context.close(); }
  });

  it("advances once through the existing API and safely displays long untrusted content", async () => {
    const { page, context, board, advances, errors } = await fixture();
    try {
      const frame = await stableFrame(page);
      await page.locator("#advance-stage").evaluate((button: HTMLButtonElement) => { button.click(); button.click(); });
      await page.waitForFunction(() => document.querySelector("#detail-feedback")?.textContent === "任务已推进至下一阶段");
      assert.equal(advances.length, 1);
      assert.equal(board.candidates[0]?.currentProgress, "pre-release-running");
      assert.equal(await page.locator("#task-progress").inputValue(), "pre-release-running");
      board.candidates[0]!.title = '多平台回归 <img src=x onerror="alert(1)"> ' + "设备连接验证".repeat(12);
      await refresh(page);
      assert.equal(await page.locator("#evidence-title img").count(), 0);
      assert.equal(await page.locator("#evidence-title").getAttribute("title"), board.candidates[0]!.title);
      assert.deepEqual(await stableFrame(page), frame);
      await page.setViewportSize({ width: 390, height: 844 });
      await page.locator('[data-detail-tab="execute"]').focus();
      await page.keyboard.press("ArrowRight");
      assert.equal(await page.locator('[data-detail-tab="records"]').getAttribute("aria-selected"), "true");
      await page.keyboard.press("ArrowRight");
      assert.equal(await page.locator('[data-detail-tab="files"]').getAttribute("aria-selected"), "true");
      assert.deepEqual(errors, []);
    } finally { await context.close(); }
  });
});
