import { workspaceFixture } from "../helpers/task-catalog-fixture.js";
import { seedTaskStage } from "../helpers/release-testing-fixture.js";
import { advanceTask, prepareTaskStage, updatePlatformStatuses } from "../helpers/release-testing-fixture.js";
import assert from "node:assert/strict";
import { existsSync, mkdirSync } from "node:fs";
import { after, before, describe, it } from "node:test";
import { chromium, type Browser, type Page } from "playwright-core";
import { PLATFORM_DEFINITIONS } from "../../src/release-testing/catalog.js";
import { fulfillAuthenticatedFrontend } from "../helpers/frontend-route.js";
import { InMemoryReleaseTestingRepository } from "../../src/release-testing/repository.js";
import { ReleaseTestingService } from "../../src/release-testing/service.js";

// These tests use a local installed browser and intercepted HTTP only. Environments
// without a browser still run the page/script boundary tests in the unit suite.
const executablePath = [chromium.executablePath(), "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "C:/Program Files/Google/Chrome/Application/chrome.exe", "/usr/bin/chromium", "/usr/bin/google-chrome"].find(existsSync);

describe("task detail browser behavior", { skip: !executablePath }, () => {
  let browser: Browser;
  before(async () => { browser = await chromium.launch({ executablePath, headless: true }); });
  after(async () => { await browser?.close(); });

  async function fixture() {
    const repository = new InMemoryReleaseTestingRepository();
    const service = new ReleaseTestingService(repository, { resolveDingTalkUsers: async name => name === "林泽"
      ? [{ userId: "lin-z-a", name: "林泽", department: "质量中心", position: "测试工程师", jobNumber: "A001" }, { userId: "lin-z-b", name: "林泽", department: "研发中心", position: "后端工程师", jobNumber: "B002" }]
      : [{ userId: `fixture-${name}`, name }] });
    await repository.savePersonnel([
      { id: "tester-1", name: "林悦", role: "tester", userId: "u1", enabled: true, sortOrder: 0, createdAt: "2026-11-20", updatedAt: "2026-11-20" },
      { id: "tester-2", name: "陈晨", role: "tester", userId: "u2", enabled: true, sortOrder: 1, createdAt: "2026-11-20", updatedAt: "2026-11-20" },
      { id: "tester-disabled", name: "已停用测试人员", role: "tester", userId: "u3", enabled: false, createdAt: "2026-11-20", updatedAt: "2026-11-20" },
      { id: "developer-1", name: "王浩", role: "developer", userId: "u4", enabled: true, createdAt: "2026-11-20", updatedAt: "2026-11-20" },
      { id: "developer-2", name: "李璇", role: "developer", userId: "u5", enabled: true, createdAt: "2026-11-20", updatedAt: "2026-11-20" },
    ]);
    const targets = PLATFORM_DEFINITIONS.filter(platform => platform.id !== "custom").map(platform => ({ id: `studio-${platform.id}`, name: "Neewer Studio", kind: platform.kind, platform: platform.id, enabled: true }));
    await repository.saveTargets([...targets, { id: "other-project", name: "Neewer Home", kind: "pc", platform: "windows", enabled: true }]);
    const project = await service.createProject({ name: "Neewer Studio", owner: "测试人员", targets: targets.map(target => target.id) });
    const task = await service.createCandidate({ projectId: project.id, title: "连接稳定性与多平台回归", owner: "测试人员", linkedTargets: project.targets, testSupports: ["协同人员"], developers: ["研发人员"] });
    task.currentProgress = "test-running";
    task.checkpoints["to-submit"].status = "passed";
    task.checkpoints["test-ready"].status = "passed";
    await repository.saveCandidate(task);
    await prepareTaskStage(service, task.id, { progress: "test-running" });
    const board = await service.board();
    board.evidence = Array.from({ length: 20 }, (_, index) => ({ id: `record-${index}`, candidateId: task.id, kind: "log", title: `设备回归记录 ${index + 1}`, stage: "test-running", createdAt: "2026-11-20T03:00:00Z" }));
    board.attachments = Array.from({ length: 17 }, (_, index) => ({ id: `file-${index}`, candidateId: task.id, fileName: `提测单-${index + 1}.pdf`, mediaType: "application/pdf", size: 2048, createdAt: "2026-11-20T03:00:00Z", category: "submission" as const, targetId: targets[0]!.id }));
    const flags = { failWrite: false, failRead: false, failCreate: false };
    const writes: Array<Record<string, unknown>> = [];
    const creations: Array<Record<string, string>> = [];
    const advances: string[] = [];
    const uploadedNames: string[] = [];
    const context = await browser.newContext({ viewport: { width: 1366, height: 768 }, locale: "zh-CN", reducedMotion: "reduce" });
    const page = await context.newPage(); page.setDefaultTimeout(8000);
    const errors: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    await context.route("**/*", async route => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      if (path === "/api/v1/test-reports") return route.fulfill({ json: null });
      if (await fulfillAuthenticatedFrontend(route)) return;
      if (path === "/api/v1/management/board") return route.fulfill({ status: flags.failRead ? 503 : 200, json: flags.failRead ? { error: "列表暂不可用" } : workspaceFixture(board, request.url()) });
      if (request.method() === "GET" && path.startsWith("/api/v1/management/tasks/")) {
        const detail = board.candidates.find(value => value.id === path.split("/").at(-1));
        return route.fulfill({ status: flags.failRead ? 503 : detail ? 200 : 404, json: flags.failRead ? { error: "列表暂不可用" } : detail ? { task: detail, evidence: board.evidence.filter(item => item.candidateId === detail.id), attachments: board.attachments.filter(item => item.candidateId === detail.id) } : { error: "任务已删除" } });
      }
      if (path === "/api/v1/management/tasks" && request.method() === "POST") {
        const form = await new Response(new Uint8Array(request.postDataBuffer()!), { headers: { "content-type": request.headers()["content-type"]! } }).formData();
        const value = Object.fromEntries([...form].map(([key, entry]) => [key, String(entry)]));
        creations.push(value);
        if (flags.failCreate) return route.fulfill({ status: 503, json: { error: "创建暂时失败" } });
        const created = await service.createCandidate({ projectId: value.projectId!, title: value.title!, owner: value.owner!, testSupports: JSON.parse(value.testSupports!), developers: JSON.parse(value.developers!), linkedTargets: JSON.parse(value.linkedTargets!) });
        board.candidates.push(created);
        return route.fulfill({ json: created });
      }
      if (path === "/api/v1/management/personnel/lookup") return route.fulfill({ json: await service.lookupPersonnel(new URL(request.url()).searchParams.get("name")!) });
      if (path === "/api/v1/management/personnel" && request.method() === "POST") {
        let person;
        try {
          person = await service.createPersonnel(request.postDataJSON() as { name: string; role: "tester" | "developer"; userId?: string });
        } catch (error) {
          const candidates = error && typeof error === "object" && "candidates" in error ? (error as { candidates?: unknown }).candidates : undefined;
          if (Array.isArray(candidates)) return route.fulfill({ status: 409, json: { error: "该姓名匹配到多个钉钉联系人，请在候选列表中选择正确的联系人", candidates } });
          throw error;
        }
        board.personnel = await service.listPersonnel();
        return route.fulfill({ json: person });
      }
      if (path.startsWith("/api/v1/management/personnel/") && request.method() === "DELETE") {
        await service.deletePersonnel(decodeURIComponent(path.split("/").at(-1)!));
        board.personnel = await service.listPersonnel();
        return route.fulfill({ json: { ok: true } });
      }
      if (request.method() === "PATCH" && path === `/api/v1/management/tasks/${task.id}`) {
        const value = request.postDataJSON() as Record<string, unknown>;
        writes.push(value);
        if (flags.failWrite) return route.fulfill({ status: 503, json: { error: "保存失败，请重试" } });
        const updated = await service.updateCandidate(task.id, value);
        board.candidates = [updated];
        return route.fulfill({ json: updated });
      }
      if (request.method() === "POST" && path.endsWith("/attachment")) {
        const match = /filename="([^"]+)"/.exec(request.postData() || "");
        assert.ok(match?.[1]);
        uploadedNames.push(match[1]);
        const category = /name="category"\r?\n\r?\n([^\r\n]+)/.exec(request.postData() || "")?.[1] as "submission" | "testing" | "requirement" | undefined;
        const targetId = /name="targetId"\r?\n\r?\n([^\r\n]+)/.exec(request.postData() || "")?.[1];
        board.attachments.push({ id: `uploaded-${uploadedNames.length}`, candidateId: task.id, fileName: match[1], mediaType: "application/pdf", size: 5, createdAt: "2026-11-20T03:00:00Z", ...(category ? { category } : {}), ...(targetId ? { targetId } : {}) });
        return route.fulfill({ json: board.candidates[0] });
      }
      if (request.method() === "POST" && path === `/api/v1/management/tasks/${task.id}/advance`) {
        advances.push(task.id);
        const updated = await advanceTask(service, task.id, request.postDataJSON());
        board.candidates = [updated];
        return route.fulfill({ json: updated });
      }
      return route.fulfill({ status: 404, json: { error: "未配置的测试请求" } });
    });
    await page.goto("http://127.0.0.1/management#tasks", { waitUntil: "networkidle" });
    await page.locator('[data-platform-focus="studio-ios"]').click();    await page.locator('[data-detail-platform="studio-ios"]').click();
    await page.locator("#evidence-modal").waitFor({ state: "visible" });
    return { page, context, board, repository, service, flags, writes, creations, advances, uploadedNames, errors };
  }

  async function switchPlatform(page: Page, platform: string, view = "plan") {
    await page.locator("#detail-execute-tab").click();
    await page.locator(`[data-detail-platform="studio-${platform}"]`).click();
    await page.locator(`#detail-${view}-tab`).click();
  }

  async function refresh(page: Page) {
    const open = await page.locator("#evidence-modal").isVisible();
    await Promise.all([
      page.waitForResponse(response => response.request().method() === "GET" && (open ? /\/management\/tasks\/[^/]+$/.test(new URL(response.url()).pathname) : new URL(response.url()).pathname === "/api/v1/management/board")),
      page.evaluate(() => document.querySelector<HTMLButtonElement>("#refresh")?.click()),
    ]);
  }

  async function stableFrame(page: Page) {
    return page.evaluate(() => {
      const dialog = document.querySelector(".evidence-dialog")!.getBoundingClientRect();
      const footer = document.querySelector(".detail-footer")!.getBoundingClientRect();
      return { x: dialog.x, y: dialog.y, width: dialog.width, height: dialog.height, footerTop: footer.top };
    });
  }

  it("keeps validation beside its field and expands long operation errors without moving the layout", async () => {
    const { page, context, writes, errors } = await fixture();
    const longError = "保存失败：当前任务已由其他人员修改，请载入最新内容后重新确认。".repeat(8) + "<script>不会执行</script>";
    const frame = () => page.locator(".detail-header, .detail-tabs, #stream-body, .detail-footer, #save-state, #advance-stage").evaluateAll(nodes => nodes.map(node => {
      const { x, y, width, height } = node.getBoundingClientRect(); return { x, y, width, height };
    }));
    try {
      await page.route("**/api/v1/management/tasks/*", async route => {
        if (route.request().method() === "PATCH") return route.fulfill({ status: 503, json: { error: longError } });
        await route.fallback();
      });
      mkdirSync(".artifacts/task-feedback", { recursive: true });
      for (const width of [1440, 768, 390, 320]) {
        await page.setViewportSize({ width, height: 1000 });
        await page.locator("#task-title").fill("反馈布局验证");
        const before = await frame();
        await page.locator("#task-title").fill(""); await page.locator("#save-state").click();
        assert.equal(await page.locator("#task-title-error").innerText(), "任务名称不能为空");
        assert.equal(await page.locator("#detail-feedback").innerText(), "");
        assert.equal(await page.locator("#task-title").evaluate(node => node === document.activeElement), true);
        await page.getByRole("tooltip").filter({ hasText: "任务名称不能为空" }).waitFor();
        assert.deepEqual(await frame(), before);
        await page.locator("#task-title").fill("反馈布局验证");
        assert.equal(await page.locator("#task-title-error").count(), 0);
        await page.locator("#task-progress-status-select > button").click();
        await page.getByRole("option", { name: "已暂停", exact: true }).click();
        await page.locator("#task-blockers").fill("");
        await page.locator("#detail-requirement-tab").click();
        await page.locator("#save-state").click();
        assert.equal(await page.locator("#detail-execute-tab").getAttribute("aria-selected"), "true");
        assert.equal(await page.locator("#task-blockers").evaluate(node => node === document.activeElement), true);
        assert.equal(await page.locator("#task-blockers").getAttribute("aria-invalid"), "true");
        await page.getByRole("tooltip").filter({ hasText: "暂停状态必须填写暂停原因" }).waitFor();
        assert.equal(await page.locator("#detail-feedback").innerText(), "");
        assert.deepEqual(await frame(), before);
        if (width === 1440 || width === 390) await page.locator("#evidence-modal").screenshot({ path: `.artifacts/task-feedback/validation-${width}.png` });
        const blockerBox = await page.locator(".detail-blockers").boundingBox();
        await page.locator("#task-blockers").fill("等待环境恢复");
        assert.equal(await page.locator("#task-blockers-error").innerText(), "");
        assert.deepEqual(await page.locator(".detail-blockers").boundingBox(), blockerBox);
        await page.locator(".detail-advance-slot").focus();
        assert.match(await page.locator("#detail-feedback").innerText(), /请先保存/);
        await page.locator("#save-state").click();
        await page.waitForFunction(() => document.querySelector("#detail-feedback")?.textContent?.startsWith("保存失败："));
        assert.deepEqual(await frame(), before, "the floating receipt occupies no layout space");
        await page.getByRole("button", { name: "展开操作反馈", exact: true }).click();
        const popup = page.getByRole("region", { name: "操作反馈详情", exact: true });
        assert.equal(await popup.locator("p").innerText(), longError);
        assert.equal(await popup.locator("script").count(), 0);
        assert.deepEqual(await frame(), before);
        const box = await popup.boundingBox(); assert(box && box.x >= 0 && box.x + box.width <= width);
        assert(box.y >= 0 && box.y + box.height <= 1000);
        if (width === 1440 || width === 390) {
          for (const theme of ["blueprint", "ocean"]) {
            await page.evaluate(value => { document.documentElement.dataset.theme = value; }, theme);
            await page.locator("#evidence-modal").screenshot({ path: `.artifacts/task-feedback/error-${theme}-${width}.png` });
          }
        }
        await page.keyboard.press("Escape");
        assert.equal(await popup.isVisible(), false);
        assert.equal(await page.locator("#evidence-modal").isVisible(), true);
        assert.equal(await page.getByRole("button", { name: "展开操作反馈", exact: true }).evaluate(node => node === document.activeElement), true);
        await page.getByRole("button", { name: "关闭操作反馈", exact: true }).click();
        assert.equal(await page.locator(".task-operation-feedback").isVisible(), false);
        await page.locator("#save-state").click();
        await page.locator(".task-operation-feedback:not([hidden])").waitFor();
        assert.equal(await page.locator("#detail-feedback").innerText(), longError, "an identical retried error opens a new receipt");
        await page.locator(".task-status-trigger").click();
        const status = page.getByRole("region", { name: "任务状态详情" });
        assert.match(await status.innerText(), /尚未分配主责/);
        assert.match(await status.innerText(), /更新于/);
        assert.equal(await page.locator(".detail-update .task-status-trigger").innerText(), "主责待分配");
        assert.equal(await page.locator(".detail-header > .task-status-notice").count(), 0, "no status is positioned below the close button");
        assert.equal(await page.locator(".detail-dates").evaluate(node => node.scrollWidth <= node.clientWidth), true);
        const statusBox = (await status.boundingBox())!;
        assert(statusBox.x >= 0 && statusBox.x + statusBox.width <= width);
        assert.deepEqual(await frame(), before);
        await page.keyboard.press("Escape");
      }
      assert.deepEqual(writes, [], "invalid drafts never reach the service");
      assert.deepEqual(errors, []);
    } finally { await context.close(); }
  });

  it("saves with only a spinner while keeping controls painted, blocking edits and preserving failed drafts", async () => {
    const { page, context, flags, writes, errors } = await fixture();
    let releaseWrite = () => {}, releaseRead = () => {};
    let writeGate: Promise<void> | undefined, readGate: Promise<void> | undefined;
    try {
      await page.route("**/api/v1/management/tasks/*", async route => {
        if (route.request().method() === "PATCH" && writeGate) await writeGate;
        await route.fallback();
      });
      await page.route("**/api/v1/management/board", async route => {
        if (readGate) await readGate;
        await route.fallback();
      });
      const appearance = () => page.locator("#task-progress-select .custom-select-trigger, #task-progress-status-select .custom-select-trigger, #detail-owner-select .custom-select-trigger, #task-report-entry, .detail-platform-entry:visible, #preview-task-notification").evaluateAll(nodes => nodes.map(node => {
        const style = getComputedStyle(node), rect = node.getBoundingClientRect();
        return { x: rect.x, y: rect.y, width: rect.width, height: rect.height, color: style.color, background: style.backgroundColor, border: style.borderColor, opacity: style.opacity, disabled: node.matches(":disabled") };
      }));
      await page.getByRole("spinbutton", { name: "进度比例" }).fill("80");
      const before = await appearance(), frame = await stableFrame(page);
      const feedback = await page.locator("#detail-feedback").innerText();
      const saveBox = await page.locator("#save-state").boundingBox();
      for (const fail of [true, false]) {
        flags.failWrite = fail;
        writeGate = new Promise<void>(resolve => { releaseWrite = resolve; });
        const count = writes.length;
        await page.locator("#save-state").click();
        await page.locator('#save-state[aria-busy="true"] .detail-save-spinner').waitFor();
        assert.equal(await page.locator("#save-state").innerText(), "保存");
        assert.deepEqual(await page.locator("#save-state").boundingBox(), saveBox);
        assert.deepEqual(await appearance(), before, "unrelated controls must not dim during a save");
        assert.deepEqual(await stableFrame(page), frame);
        assert.equal(await page.locator("#stream-body").evaluate(el => el.hasAttribute("inert")), true);
        assert.equal(await page.locator(".detail-tabs").evaluate(el => el.hasAttribute("inert")), true);
        assert.equal(await page.locator(".detail-save-spinner").evaluate(el => getComputedStyle(el).animationIterationCount), "infinite");
        if (fail) {
          mkdirSync(".artifacts/task-save", { recursive: true });
          await page.screenshot({ path: ".artifacts/task-save/saving.png" });
        }
        assert.doesNotMatch(await page.locator("#detail-feedback").innerText(), /保存中|处理中/);
        if (fail) assert.equal(await page.locator("#detail-feedback").innerText(), feedback);
        await page.locator("#save-state").evaluate(el => (el as HTMLButtonElement).click());
        if (!fail) readGate = new Promise<void>(resolve => { releaseRead = resolve; });
        const readStarted = !fail ? page.waitForRequest(request => request.url().endsWith("/api/v1/management/board")) : undefined;
        releaseWrite(); writeGate = undefined;
        if (fail) {
          await page.waitForFunction(() => document.querySelector("#detail-feedback")?.textContent?.endsWith("保存失败，请重试"));
          assert.equal(await page.getByRole("spinbutton", { name: "进度比例" }).inputValue(), "80");
          assert.equal(await page.locator("#save-state").isEnabled(), true);
        } else {
          await readStarted;
          assert.equal(await page.locator("#refresh").getAttribute("data-loading"), null, "post-save refresh stays in the background");
          assert.deepEqual(await appearance(), before);
          releaseRead(); readGate = undefined;
          await page.waitForFunction(() => document.querySelector("#detail-feedback")?.textContent?.endsWith("任务状态已保存"));
        }
        await page.locator(".detail-save-spinner").waitFor({ state: "detached" });
        assert.equal(writes.length, count + 1, "duplicate clicks cannot produce duplicate saves");
        assert.equal(await page.locator("#stream-body").evaluate(el => el.hasAttribute("inert")), false);
      }
      await page.locator(".task-operation-feedback").waitFor({ state: "hidden", timeout: 7000 });
      assert.deepEqual(await stableFrame(page), frame, "the success receipt disappears without moving controls");
      assert.deepEqual(errors, []);
    } finally { releaseWrite(); releaseRead(); await context.close(); }
  });

  it("preserves an explicitly cleared compatibility matrix across saves and reopening", async () => {
    const { page, context, board, errors } = await fixture();
    try {
      await page.locator("#detail-plan-tab").click();
      const options = page.locator("#detail-plan-panel .detail-compatibility-option input");
      assert.equal(await options.count(), 6);
      assert.equal(await page.locator("#detail-plan-panel .detail-compatibility-option input:checked").count(), 6);
      for (const option of await options.all()) await option.uncheck();
      await page.locator("#save-state").click();
      await page.waitForFunction(() => document.querySelector("#detail-feedback")?.textContent?.endsWith("任务状态已保存"));
      assert.deepEqual(board.candidates[0]!.testing?.["studio-ios"]?.compatibilityVersionIds, []);
      await page.locator("#close-evidence").click();
      await page.locator('[data-platform-focus="studio-ios"]').click();
      await page.locator("#detail-plan-tab").click();
      assert.equal(await page.locator("#detail-plan-panel .detail-compatibility-option input:checked").count(), 0);
      await switchPlatform(page, "android");
      assert.equal(await page.locator("#detail-plan-panel .detail-compatibility-option input:checked").count(), 8);
      assert.deepEqual(errors, []);
    } finally { await context.close(); }
  });

  it("aligns every work page and attachment control without moving the dialog or footer", async () => {
    const { page, context, errors } = await fixture();
    mkdirSync(".artifacts/detail-cleanup", { recursive: true });
    try {
      for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
        await page.setViewportSize(viewport);
        await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
        const frame = await stableFrame(page);
        let heading: unknown;
        let upload: unknown;
        let platformGrid: unknown;
        for (const view of ["execute", "requirement", "files", "plan", "records"]) {
          await page.locator(`#detail-${view}-tab`).click();
          assert.equal(await page.locator(".detail-page:visible").count(), 1);
          if (view === "records") assert.equal(await page.locator("#detail-record-panel .detail-page-heading").isVisible(), false);
          else {
          const geometry = await page.locator(".detail-page-heading:visible").evaluate(element => {
            const content = document.querySelector("#stream-body")!.getBoundingClientRect();
            const title = element.querySelector("h3")!.getBoundingClientRect();
            const line = element.getBoundingClientRect();
            return { x: title.x - content.x, y: title.y - content.y, height: title.height, line: line.bottom - content.y, width: line.width };
          });
          heading ??= geometry;
          assert.deepEqual(geometry, heading, `${view} must use the same heading geometry`);
          }
          assert.deepEqual(await stableFrame(page), frame);
          if (["requirement", "files", "plan", "records"].includes(view)) {
            const bounds = await page.locator(".detail-page:visible").evaluate(element => ({
              scrollBottom: element.querySelector(".detail-page-scroll")!.getBoundingClientRect().bottom,
              pagerTop: element.querySelector(".detail-pager")!.getBoundingClientRect().top,
            }));
            assert.ok(bounds.scrollBottom <= bounds.pagerTop, "pagination must have its own space outside the scrolling form");
          }
          if (view === "requirement" || view === "files" || view === "plan") {
            const controls = await page.locator(".detail-page:visible").evaluate(element => {
              const fields = element.querySelector(".detail-page-fields")!.getBoundingClientRect();
              const heading = element.querySelector(".detail-attachment-head")!.getBoundingClientRect();
              const button = element.querySelector(".detail-upload > button")!.getBoundingClientRect();
              const input = element.querySelector("textarea")!.getBoundingClientRect();
              return { gap: heading.top - fields.bottom, width: button.width, height: button.height, textareaHeight: input.height };
            });
            upload ??= controls;
            assert.deepEqual(controls, upload, `${view} must use the same attachment spacing and control sizes`);
          }
          if (["execute", "files", "plan", "records"].includes(view)) {
            const entries = await page.locator(".detail-platform-entry:visible").evaluateAll(nodes => nodes.map(node => {
              const { x, y, width, height } = node.getBoundingClientRect(); return { x, y, width, height };
            }));
            platformGrid ??= entries;
            if (view === "records") assert.deepEqual(entries.map(({ x, width, height }) => ({ x, width, height })), (platformGrid as typeof entries).map(({ x, width, height }) => ({ x, width, height })), "compact timeline preserves platform widths");
            else assert.deepEqual(entries, platformGrid, `${view}: every platform grid shares the same geometry`);
            assert.equal(entries.filter(entry => entry.y === entries[0]?.y).length, viewport.width > 900 ? 6 : 2);
          }
          await page.screenshot({ path: `.artifacts/detail-cleanup/${view}-${viewport.width}.png` });
          await page.locator(".detail-page-scroll:visible").evaluate(element => element.scrollTop = element.scrollHeight);
        }
      }
      await page.locator("#detail-execute-tab").click();
      for (const view of ["requirement", "files", "plan", "records", "execute"]) {
        await page.keyboard.press("ArrowRight");
        assert.equal(await page.locator(`#detail-${view}-tab`).getAttribute("aria-selected"), "true");
        assert.equal(await page.locator(".detail-page:visible").getAttribute("aria-labelledby"), `detail-${view}-tab`);
      }
      assert.deepEqual(errors, []);
    } finally { await context.close(); }
  });

  it("keeps actions and submission fields stationary while editing and saving at narrow widths", async () => {
    const { page, context, errors } = await fixture();
    const positions = () => page.locator(".detail-footer, .detail-footer-actions > *").evaluateAll(elements => elements.map(element => {
      const rect = element.getBoundingClientRect();
      return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
    }));
    try {
      for (const width of [1440, 520, 390, 320]) {
        await page.setViewportSize({ width, height: 900 });
        await page.locator("#detail-requirement-tab").click();
        const initial = await positions();
        await page.locator("#requirement-summary").fill(`编辑状态布局复核 ${width}`);
        assert.deepEqual(await positions(), initial, `editing must not move actions at ${width}`);
        await page.locator("#save-state").click();
        await page.waitForFunction(() => document.querySelector("#detail-feedback")?.textContent?.endsWith("任务状态已保存"));
        assert.deepEqual(await positions(), initial, `saving must not move actions at ${width}`);
        await page.locator("#detail-files-tab").click();
        await page.locator("#submission-download-url").scrollIntoViewIfNeeded();
        const focus = await page.locator("#submission-focus").boundingBox();
        await page.locator("#submission-download-url").fill("https://www.pgyer.com/layout-review");
        assert.deepEqual(await page.locator("#submission-focus").boundingBox(), focus, "a download URL must not insert a block above the test focus");
        await page.locator("#submission-download-url").fill("");
      }
      assert.deepEqual(errors, []);
    } finally { await context.close(); }
  });

  it("uses one aligned identity row for overview and platforms with stable header geometry", async () => {
    const { page, context, errors } = await fixture();
    mkdirSync(".artifacts/detail-layout", { recursive: true });
    try {
      for (const width of [1440, 390, 320]) {
        await page.setViewportSize({ width, height: 900 });
        await page.locator("#detail-execute-tab").click();
        const frame = await stableFrame(page);
        const check = async () => {
          const geometry = await page.locator(".detail-header").evaluate(header => {
            const identity = header.querySelector(".detail-context")!;
            const slot = identity.querySelector(".project-logo")!.getBoundingClientRect();
            const icon = identity.querySelector(".project-logo")!.getBoundingClientRect();
            const title = header.querySelector("h2")!.getBoundingClientRect();
            const meta = header.querySelector(".detail-dates")!.getBoundingClientRect();
            return { slot: { x: slot.x, y: slot.y, width: slot.width, height: slot.height },
              iconCentered: Math.abs(slot.x + slot.width / 2 - icon.x - icon.width / 2) < 1 && Math.abs(slot.y + slot.height / 2 - icon.y - icon.height / 2) < 1,
              titleX: title.x, metaX: meta.x, overflow: identity.scrollWidth > identity.clientWidth || header.scrollWidth > header.clientWidth };
          });
          assert.equal(geometry.iconCentered, true);
          assert.equal(geometry.overflow, false, `header fits at ${width}`);
          assert.equal(geometry.slot.x, geometry.titleX);
          assert.equal(geometry.titleX, geometry.metaX);
          assert.equal(await page.locator(".detail-header .project-logo, .detail-header .platform-icon").count(), 1);
          return geometry.slot;
        };
        const identity = await check();
        if (width === 1440) await page.screenshot({ path: ".artifacts/detail-layout/overview.png" });
        for (const platform of ["ios", "android-tablet", "harmonyos"]) {
          await page.locator(`[data-detail-platform="studio-${platform}"]`).click();
          assert.deepEqual(await check(), identity, "switching scope retains icon position and size");
          assert.deepEqual(await stableFrame(page), frame);
          if (platform === "ios" && width !== 390) await page.screenshot({ path: `.artifacts/detail-layout/platform-${width}.png` });
          await page.locator("#detail-execute-tab").click();
        }
        await page.locator('[data-detail-platform="studio-ios"]').click();
      }
      assert.deepEqual(errors, []);
    } finally { await context.close(); }
  });

  it("keeps navigation counts and platform stage labels from shifting nearby controls", async () => {
    const { page, context, board, errors } = await fixture();
    try {
      const source = board.attachments[0]!;
      board.attachments = Array.from({ length: 99 }, (_, index) => ({ ...source, id: `count-${index}` }));
      await refresh(page);
      const positions = (selector: string) => page.locator(selector).evaluateAll(elements => elements.map(element => {
        const rect = element.getBoundingClientRect();
        return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
      }));
      const tabs = await positions(".detail-tabs > button");
      const platforms = await positions(".detail-scope-identity");
      board.attachments.push({ ...source, id: "count-100" });
      board.candidates[0]!.targetProgress!["studio-ios"]!.currentProgress = "to-submit";
      await refresh(page);
      assert.equal(await page.locator("#detail-file-count").textContent(), "100");
      assert.deepEqual(await positions(".detail-tabs > button"), tabs, "three-digit counts must not move the navigation");
      assert.deepEqual(await positions(".detail-scope-identity"), platforms, "stage text length must not move adjacent platforms");
      assert.deepEqual(errors, []);
    } finally { await context.close(); }
  });

  it("keeps all evidence rows reachable on short screens", async () => {
    const { page, context, errors } = await fixture();
    try {
      for (const viewport of [{ width: 390, height: 667 }, { width: 1366, height: 600 }]) {
        await page.setViewportSize(viewport);
        await page.locator("#detail-records-tab").click();
        const scroll = page.locator("#detail-record-panel .detail-page-scroll");
        await scroll.evaluate(element => element.scrollTop = element.scrollHeight);
        const area = await scroll.boundingBox();
        const row = await page.locator("#detail-records .detail-record").last().boundingBox();
        assert.ok(area && row && row.y >= area.y && row.y + row.height <= area.y + area.height, `last evidence row must be accessible at ${viewport.width}×${viewport.height}`);
        const list = await page.locator("#detail-records").evaluate(element => ({ available: element.clientHeight, content: element.scrollHeight }));
        assert.ok(list.content <= list.available + 1, "the evidence list must not clip rows inside a hidden overflow container");
      }
      assert.deepEqual(errors, []);
    } finally { await context.close(); }
  });

  it("keeps attachment pagination independent and recovers when a refreshed list shrinks", async () => {
    const { page, context, board, errors } = await fixture();
    try {
      const source = [...board.attachments];
      board.attachments.push(...source.map(file => ({ ...file, id: `requirement-${file.id}`, fileName: `需求-${file.fileName}`, category: "requirement" as const })));
      board.attachments.push(...source.map(file => ({ ...file, id: `plan-${file.id}`, fileName: `方案-${file.fileName}`, category: "testing" as const })));
      await refresh(page);
      for (const [view, list] of [["requirement", "requirement-files"], ["files", "files"], ["plan", "plan"]]) {
        await page.locator(`#detail-${view}-tab`).click();
        assert.match(await page.locator(`#detail-${list} .detail-record a`).first().textContent() ?? "", /提测单-1.pdf$/);
        await page.locator(`[data-detail-list="${list}"][data-detail-page="1"]`).click();
        assert.match(await page.locator(`#detail-${list} .detail-record a`).first().textContent() ?? "", /提测单-7.pdf$/);
      }
      await page.locator("#detail-requirement-tab").click();
      assert.match(await page.locator("#detail-requirement-files .detail-record a").first().textContent() ?? "", /提测单-7.pdf$/);
      board.attachments = board.attachments.filter(file => file.category !== "requirement" || file.id === "requirement-file-0");
      await refresh(page);
      await page.waitForFunction(() => document.querySelectorAll("#detail-requirement-files .detail-record").length === 1);
      assert.equal(await page.locator("#detail-requirement-files .detail-record").count(), 1);
      assert.equal(await page.locator('[data-detail-list="requirement-files"][data-detail-page="-1"]').isDisabled(), true);
      assert.equal(await page.locator('[data-detail-list="requirement-files"][data-detail-page="1"]').isDisabled(), true);
      assert.deepEqual(errors, []);
    } finally { await context.close(); }
  });

  it("hides compatibility for unconfigured platforms without hiding their test plan or attachments", async () => {
    const { page, context, board, errors } = await fixture();
    try {
      await page.locator('[data-detail-tab="plan"]').click();
      const panel = page.locator("#detail-plan-panel");
      assert.equal(await panel.getByRole("region", { name: "兼容矩阵", exact: true }).count(), 1);
      for (const name of ["Server", "AI"]) {
        await switchPlatform(page, name.toLowerCase());
        assert.equal(await panel.locator(".detail-compatibility").count(), 0);
        assert.equal(await page.locator("#testing-content").isVisible(), true);
        assert.equal(await page.locator("#test-plan-attachment").count(), 1);
        assert.doesNotMatch(await panel.innerText(), /兼容矩阵|没有可用的官方兼容版本|0 项已选/);
      }
      await switchPlatform(page, "server");
      mkdirSync(".artifacts/compatibility-visibility", { recursive: true });
      for (const width of [1366, 390]) {
        await page.setViewportSize({ width, height: 900 });
        assert.equal(await page.locator(".evidence-dialog").evaluate(el => el.scrollWidth <= el.clientWidth), true);
        await page.screenshot({ path: `.artifacts/compatibility-visibility/plan-server-${width}.png` });
      }
      await switchPlatform(page, "ios");
      assert.equal(await panel.locator(".detail-compatibility-option").count(), 6);
      board.compatibilityMatrix!.find(system => system.id === "ios")!.versions = [];
      await refresh(page);
      assert.equal(await panel.locator(".detail-compatibility").count(), 0);
      assert.deepEqual(errors, []);
    } finally { await context.close(); }
  });

  it("selects a platform within the task and never advances a sibling", async () => {
    const { page, context, board, repository, service, advances, errors } = await fixture();
    try {
      const task = await prepareTaskStage(service, board.candidates[0]!.id, { linkedTargets: ["studio-android", "studio-ios"], progress: "test-running" });
      const online = task.targetProgress!["studio-ios"]!;
      online.currentProgress = "release-flow"; online.releaseState = "launched"; online.progressStatus = "completed";
      await repository.saveCandidate(task); board.candidates = (await service.board()).candidates; await refresh(page);
      await page.locator("#close-evidence").click();
      await page.locator("[data-task-open]").first().click();
      await page.locator("#close-evidence").waitFor();
      assert.equal(await page.locator("#advance-stage, #detail-route, #task-progress").count(), 3);
      assert.equal(await page.locator("#detail-overall-progress").count(), 0);
      const frame = await stableFrame(page);
      assert.equal(await page.locator(".detail-platform-entry").count(), 2);
      await page.locator('[data-detail-platform="studio-android"]').click();
      assert.deepEqual(await stableFrame(page), frame);
      assert.match(await page.locator('[data-detail-platform][aria-pressed=true]').innerText(), /Android/);
      assert.equal(await page.locator("#advance-stage").isDisabled(), true);
      await page.getByRole("spinbutton", { name: "进度比例" }).fill("100"); await page.locator("#save-state").click();
      await page.locator("#advance-stage:enabled").waitFor();
      const sibling = structuredClone(board.candidates[0]!.targetProgress!["studio-ios"]);
      await page.locator("#advance-stage").click();
      await page.waitForFunction(() => document.querySelector<HTMLInputElement>("#task-progress")?.value === "pre-release-running");
      assert.equal(advances.length, 1); assert.deepEqual(board.candidates[0]!.targetProgress!["studio-ios"], sibling);
      await switchPlatform(page, "ios", "execute");
      assert.equal(await page.locator("#advance-stage").isDisabled(), true);
      assert.match(await page.locator("#detail-route [aria-current=step]").innerText(), /已上线/);
      assert.deepEqual(errors, []);
    } finally { await context.close(); }
  });

  it("requires the current stage to be completed before advancing", async () => {
    const { page, context, board, service, repository, uploadedNames, writes, errors } = await fixture();
    try {
      const resetToSubmit = async () => {
        board.candidates = [await seedTaskStage(repository, board.candidates[0]!.id, "to-submit")];
        await refresh(page);
      };
      await resetToSubmit();
      await page.locator('[data-detail-tab="execute"]').click();
      assert.equal(await page.locator("#advance-stage").isDisabled(), false);
      assert.equal(await page.locator("#task-progress-status-select .custom-select-trigger").isDisabled(), true);
      await page.locator("#advance-stage").click();
       await page.waitForFunction(() => document.querySelector("#detail-feedback")?.textContent?.endsWith("当前平台已推进至下一阶段"));
       assert.equal(board.candidates[0]?.targetProgress?.["studio-ios"]?.currentProgress, "test-ready");
       assert.equal(board.candidates[0]?.targetProgress?.["studio-android"]?.currentProgress, "to-submit");
      await resetToSubmit();
      const stageOptions = await page.locator("#task-progress-select [role=option]").allTextContents();
       assert.deepEqual(stageOptions, ["待提测", "待测试", "测试环境", "预发环境", "内测", "报告准备"]);
      assert.equal(await page.locator("#task-progress").inputValue(), "to-submit");
      assert.equal(await page.locator("#task-progress-status").inputValue(), "");
      assert.equal(await page.locator("#task-progress-status-select .custom-select-trigger").isDisabled(), true);
       assert.equal(await page.locator("#task-progress-select .custom-select-trigger").isEnabled(), true);
      await page.locator('[data-detail-tab="files"]').click();
      assert.equal(await page.locator("#detail-files-tab").getAttribute("aria-selected"), "true");
      assert.equal(await page.locator("#detail-file-panel").isHidden(), false);
      assert.equal(await page.locator("#detail-record-panel").isHidden(), true);
      assert.equal(await page.locator(".is-guided").count(), 0);
      assert.equal(await page.locator("#detail-file-panel .detail-attachment-head h3").textContent(), "附件上传");
      const submissionFrame = await stableFrame(page);
      assert.deepEqual(await stableFrame(page), submissionFrame);
       await page.locator('[data-detail-tab="execute"]').click();
       assert.equal(await page.locator("#task-progress").inputValue(), "to-submit");
      assert.equal(await page.locator(".detail-stop.is-connector-current .detail-stop-connector").evaluate(element => getComputedStyle(element).animationName), "detail-route-beam");
      assert.equal(await page.locator(".detail-stop.is-next:not(.is-terminal) .detail-tick").evaluate(element => getComputedStyle(element).animationName), "detail-next-pulse");
      await page.locator('[data-detail-tab="plan"]').click();
      assert.equal(await page.locator("#detail-plan-tab").getAttribute("aria-selected"), "true");
      assert.equal(await page.locator("#detail-plan-panel").isHidden(), false);
      assert.equal(await page.locator("#detail-file-panel").isHidden(), true);
      assert.equal(await page.locator("#detail-plan-panel .detail-attachment-head h3").textContent(), "附件上传");
      const testingWidth = await page.locator("#testing-content").evaluate(element => Math.round(element.getBoundingClientRect().width));
      const testingGridWidth = await page.locator("#detail-plan-panel .detail-textarea-label").evaluate(element => Math.round(element.getBoundingClientRect().width));
      assert.equal(testingWidth, testingGridWidth);
      assert.equal(await page.locator("#detail-plan-panel [data-compatibility-platform]").getAttribute("data-compatibility-platform"), "studio-ios");
      assert.equal(await page.locator("#detail-plan-panel .detail-compatibility-option").count(), 6);
      assert.equal(await page.locator("#detail-plan-panel .detail-compatibility-option input:checked").count(), 6);
      assert.equal(await page.getByRole("checkbox", { name: "iOS 17", exact: true }).isChecked(), true);
      assert.equal(await page.locator("#detail-plan-panel .detail-compatibility-option").evaluateAll(nodes => nodes.every(node => {
        const box = node.getBoundingClientRect(); return box.width <= 34 && box.height <= 34;
      })), true);
      for (const input of await page.locator('#detail-plan-panel .detail-compatibility-option input:not([data-version="ios-17"])').all()) await input.uncheck();
      assert.equal(await page.locator('#detail-plan-panel .detail-compatibility-option input[data-version="ios-17"]').isChecked(), true);
      await page.locator("#save-state").click();
      await page.waitForFunction(() => document.querySelector("#detail-feedback")?.textContent?.endsWith("任务状态已保存"));
      await switchPlatform(page, "android");
      assert.equal(await page.locator("#detail-plan-panel [data-compatibility-platform]").getAttribute("data-compatibility-platform"), "studio-android");
      assert.equal(await page.locator('#detail-plan-panel [data-compatibility-target="studio-android"] .detail-compatibility-option').count(), 8);
      assert.equal(await page.locator("#detail-plan-panel .detail-compatibility-option input:checked").count(), 8);
      for (const input of await page.locator('#detail-plan-panel .detail-compatibility-option input:not([data-version="android-16"])').all()) await input.uncheck();
      await page.locator("#save-state").click();
      await page.waitForFunction(() => document.querySelector("#detail-feedback")?.textContent?.endsWith("任务状态已保存"));
      assert.match(await page.locator('[data-detail-platform="studio-android"][aria-pressed="true"]').innerText(), /Android/);
      assert.equal(await page.locator("#detail-plan-panel [data-compatibility-platform]").getAttribute("data-compatibility-platform"), "studio-android");
      await switchPlatform(page, "ios");
      assert.equal(await page.locator('#detail-plan-panel .detail-compatibility-option input[data-version="ios-17"]').isChecked(), true);
      const savedTesting = writes.at(-1)?.testing as Record<string, { compatibilityVersionIds?: string[] }>;
      assert.deepEqual(savedTesting["studio-ios"]?.compatibilityVersionIds, ["ios-17"]);
      assert.deepEqual(savedTesting["studio-android"]?.compatibilityVersionIds, ["android-16"]);
      assert.equal(await page.locator("#test-plan-attachment").getAttribute("aria-label"), "选择附件，可一次选择多个文件");
      assert.equal(await page.locator("#detail-plan-file-name").textContent(), "选择附件");
      assert.equal(await page.locator("#upload-test-plan").evaluate(element => getComputedStyle(element).width), await page.locator("#upload-attachment").evaluate(element => getComputedStyle(element).width));
      await page.locator("#test-plan-attachment").setInputFiles([
        { name: "测试计划.xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", buffer: Buffer.from("plan") },
        { name: "回归用例.xmind", mimeType: "application/octet-stream", buffer: Buffer.from("cases") },
      ]);
      assert.equal(await page.locator("#detail-plan-file-name").textContent(), "已选择 2 个附件");
      assert.equal(await page.locator("#detail-plan-panel [data-file-picker]").getAttribute("data-file-picker-state"), "selected");
      await page.locator("#detail-plan-panel [data-file-picker-clear]").click();
      assert.equal(await page.locator("#detail-plan-file-name").textContent(), "选择附件");
      assert.equal(await page.locator("#upload-test-plan").isDisabled(), true);
      assert.equal(await page.locator("#test-plan-attachment").evaluate((input: HTMLInputElement) => input.files?.length ?? 0), 0);
      await page.locator("#test-plan-attachment").setInputFiles([
        { name: "测试计划.xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", buffer: Buffer.from("plan") },
        { name: "回归用例.xmind", mimeType: "application/octet-stream", buffer: Buffer.from("cases") },
      ]);
      await page.locator("#upload-test-plan").click();
      await page.waitForFunction(() => document.querySelector("#detail-feedback")?.textContent?.endsWith("测试附件已上传（2 个）"));
      assert.equal(await page.locator("#detail-plan-count").textContent(), "2");
      assert.deepEqual(uploadedNames, ["测试计划.xlsx", "回归用例.xmind"]);

       board.candidates = [await prepareTaskStage(service, board.candidates[0]!.id, { progress: "test-running" })];
      await refresh(page);
      assert.equal(await page.locator("#task-progress-status").inputValue(), "in-progress");
      assert.equal(await page.locator("#task-progress-status-select .custom-select-trigger").isDisabled(), false);
      assert.equal(await page.locator(".is-guided").count(), 0);
      await page.locator('[data-detail-tab="execute"]').click();
      await page.locator("#task-progress-status-select .custom-select-trigger").click();
      assert.deepEqual(await page.locator("#task-progress-status-select [role=option]").allTextContents(), ["测试中", "待修复", "已暂停", "已完成"]);
      assert.deepEqual(errors, []);
    } finally { await context.close(); }
  });

  it("preserves scoped platform choices, drafts, focus and pending files through refresh and failed saves", async () => {
    const { page, context, flags, writes, uploadedNames, errors } = await fixture();
    try {
      assert.equal(await page.locator("[data-detail-platform]:visible").count(), PLATFORM_DEFINITIONS.filter(platform => platform.id !== "custom").length);
      assert.equal(await page.locator('[data-detail-platform="other-project"]').count(), 0);
      const frame = await stableFrame(page);
      await page.locator("#task-progress-status-select .custom-select-trigger").click();
      await page.locator('#task-progress-status-select [data-value="blocked"]').click();
      await page.locator("#task-blockers").fill("网络中断；等待设备");
      await page.locator("#task-blockers").evaluate(element => { element.dataset.mountMarker = "original"; });
      await page.locator('[data-detail-tab="files"]').click();
      assert.equal(await page.locator("#detail-file-name").textContent(), "选择附件");
      assert.equal(await page.locator("#task-attachment").getAttribute("aria-label"), "选择附件，可一次选择多个文件");
      await page.locator("#task-attachment").setInputFiles([
        { name: "draft.pdf", mimeType: "application/pdf", buffer: Buffer.from("draft") },
        { name: "notes.pdf", mimeType: "application/pdf", buffer: Buffer.from("notes") },
      ]);
      await page.locator('[data-detail-tab="execute"]').click();
      await page.locator("#task-blockers").focus();
      await refresh(page);
      assert.equal(await page.locator("#task-blockers").inputValue(), "网络中断；等待设备");
      assert.equal(await page.locator("#task-blockers").getAttribute("data-mount-marker"), "original");
      assert.equal(await page.evaluate(() => document.activeElement?.id), "task-blockers");
      assert.equal(await page.locator("[data-detail-platform]:visible").count(), PLATFORM_DEFINITIONS.filter(platform => platform.id !== "custom").length);
      assert.deepEqual(await page.locator("#task-attachment").evaluate((input: HTMLInputElement) => [...(input.files || [])].map(file => file.name)), ["draft.pdf", "notes.pdf"]);
      assert.equal(await page.locator("#advance-stage").isDisabled(), true);
      flags.failWrite = true;
      await page.locator("#save-state").click();
      await page.waitForFunction(() => document.querySelector("#detail-feedback")?.textContent?.endsWith("保存失败，请重试"));
      assert.equal(await page.locator("#save-state").isEnabled(), true);
      assert.equal(await page.locator("#task-blockers").inputValue(), "网络中断；等待设备");
      flags.failWrite = false;
      await page.locator("#save-state").click();
      await page.waitForFunction(() => document.querySelector("#detail-feedback")?.textContent?.endsWith("任务状态已保存"));
      assert.equal(writes.length, 2);
      assert.deepEqual(writes[1]?.blockers, ["网络中断", "等待设备"]);
      assert.equal(writes[1]?.progressStatus, "blocked");
      assert.equal(writes[1]?.linkedTargets, undefined, "platform configuration is saved only from the separate settings dialog");
      assert.equal(await page.locator("#save-state").isDisabled(), true);
      assert.equal(await page.locator("#task-attachment").evaluate((input: HTMLInputElement) => input.files?.[0]?.name), "draft.pdf");
      assert.deepEqual(await stableFrame(page), frame);
      await page.locator('[data-detail-tab="files"]').click();
      await page.locator("#upload-attachment").click();
      await page.waitForFunction(() => document.querySelector("#detail-feedback")?.textContent?.endsWith("提测内容已上传（2 个）"));
      assert.equal(await page.locator("#detail-file-count").textContent(), "19");
      assert.deepEqual(uploadedNames, ["draft.pdf", "notes.pdf"]);
      assert.deepEqual(errors, []);
    } finally { await context.close(); }
  });

  it("shows seven records or six files with pagination pinned to the bottom across full, short and empty pages", async () => {
    const { page, context, board, errors } = await fixture();
    try {
      assert.equal(await page.locator("#detail-record-count").textContent(), "20");
      for (const viewport of [{ width: 1366, height: 768 }, { width: 1440, height: 900 }, { width: 390, height: 844 }]) {
        await page.setViewportSize(viewport);
        await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
        if (viewport.width < 900) await page.locator('[data-detail-tab="execute"]').click();
        const frame = await stableFrame(page);
        for (const kind of ["records", "files"] as const) {
          await page.locator(`[data-detail-tab="${kind}"]`).click();
          const previous = page.locator(`[data-detail-list="${kind}"][data-detail-page="-1"]`).first();
          const next = page.locator(`[data-detail-list="${kind}"][data-detail-page="1"]`).first();
          while (await previous.isEnabled()) await previous.click();
          assert.equal(await page.locator(`#detail-${kind} .detail-record`).count(), kind === "records" ? 7 : 6);
          const titles: string[] = [];
          let pagerTop: number | undefined;
          while (true) {
            const dimensions = await page.locator(".detail-page-scroll:visible").evaluate(element => ({ height: element.clientHeight, content: element.scrollHeight, width: element.clientWidth, contentWidth: element.scrollWidth }));
            if (kind === "records") await page.locator(".detail-page-scroll:visible").evaluate(el => el.scrollTop = el.scrollHeight);
            assert.ok(dimensions.contentWidth <= dimensions.width + 1);
            const pager = await previous.locator("..").boundingBox();
            assert.ok(pager);
            pagerTop ??= pager.y;
            assert.equal(pager.y, pagerTop, `pagination must not move between pages: ${JSON.stringify({ viewport, kind, dimensions })}`);
            if (kind === "records") {
              const bottomGap = frame.footerTop - pager.y - pager.height;
              assert.ok(bottomGap >= 8 && bottomGap <= 12, JSON.stringify({ viewport, kind, bottomGap }));
            }
            const lastRow = await page.locator(`#detail-${kind} .detail-record`).last().boundingBox();
            if (kind === "records") assert.ok(lastRow && lastRow.y + lastRow.height <= pager.y - 8);
            titles.push(...await page.locator(`#detail-${kind} .detail-record ${kind === "records" ? "strong" : "a"}`).allTextContents());
            assert.deepEqual(await stableFrame(page), frame);
            if (await next.isDisabled()) break;
            await next.click();
          }
          assert.equal(titles.length, kind === "records" ? 20 : 17);
          assert.ok(titles.includes(kind === "records" ? "设备回归记录 20" : "提测单-17.pdf"));
        }
      }
      const pager = await page.locator("#detail-file-panel .detail-pager").boundingBox();
      board.attachments = [];
      await refresh(page);
      await page.locator("#detail-files .detail-empty").waitFor({ state: "visible" });
      assert.equal(await page.locator("#detail-files .detail-empty").isVisible(), true);
      assert.deepEqual(await page.locator("#detail-file-panel .detail-pager").boundingBox(), pager);
      assert.equal(await page.locator('[aria-label="下一页提测内容"]').isDisabled(), true);
      assert.deepEqual(errors, []);
    } finally { await context.close(); }
  });

  it("shares completion dates in the task summary across platforms, save, reopen and clear", async () => {
    const { page, context, board, flags, writes, errors } = await fixture();
    try {
      const summary = page.locator("#detail-execution");
      const planned = summary.getByLabel("预计完成时间", { exact: true });
      const actual = summary.getByLabel("实际完成时间", { exact: true });
      assert.equal(await page.locator('#detail-plan-panel input[type="date"]').count(), 0);
      const initialProgress = board.candidates[0]!.currentProgress;
      const initialPlatformProgress = structuredClone(board.candidates[0]!.targetProgress);
      const frame = await stableFrame(page);
      assert.equal(await planned.inputValue(), "");
      assert.equal(await actual.inputValue(), "");
      await planned.fill("2026-11-27");
      await actual.fill("2026-11-25");
      await page.locator("#save-state").click();
      await page.waitForFunction(() => document.querySelector("#detail-feedback")?.textContent?.endsWith("任务状态已保存"));
      await switchPlatform(page, "android", "execute");
      assert.equal(await planned.inputValue(), "2026-11-27");
      assert.equal(await actual.inputValue(), "2026-11-25");
      await planned.fill("2026-11-28");
      await actual.fill("2026-11-29");
      flags.failWrite = true;
      await page.locator("#save-state").click();
      await page.waitForFunction(() => document.querySelector("#detail-feedback")?.textContent?.endsWith("保存失败，请重试"));
      assert.equal(await planned.inputValue(), "2026-11-28");
      assert.equal(await actual.inputValue(), "2026-11-29");
      flags.failWrite = false;
      await page.locator("#save-state").click();
      await page.waitForFunction(() => document.querySelector("#detail-feedback")?.textContent?.endsWith("任务状态已保存"));
      assert.equal(await page.locator('[data-detail-platform="studio-android"][aria-pressed="true"]').count(), 1);
      assert.equal(board.candidates[0]!.plannedCompletionDate, "2026-11-28");
      assert.equal(board.candidates[0]!.actualCompletionDate, "2026-11-29");
      assert.equal(writes.at(-1)?.progressStatus, undefined);
      assert.deepEqual(board.candidates[0]!.targetProgress, initialPlatformProgress, "global dates cannot change platform progress");
      assert.equal(board.candidates[0]!.currentProgress, initialProgress);
      assert.deepEqual(await stableFrame(page), frame);

      await page.locator("#close-evidence").click();
      await page.locator('[data-platform-focus="studio-ios"]').click();
      await page.locator('[data-detail-platform="studio-ios"]').click();
      assert.equal(await planned.inputValue(), "2026-11-28");
      assert.equal(await actual.inputValue(), "2026-11-29");
      await actual.scrollIntoViewIfNeeded();
      const plannedBox = await planned.boundingBox();
      const actualBox = await actual.boundingBox();
      const ownerBox = await page.locator("#detail-owner-select .custom-select-trigger").boundingBox();
      const supportBox = await page.locator("#detail-supports-select .select-tag-control").boundingBox();
      const relatedBox = await page.locator("#detail-related-select .select-tag-control").boundingBox();
      const priorityBox = await page.locator("#task-priority-select .custom-select-trigger").boundingBox();
      assert.ok(plannedBox && actualBox && ownerBox && supportBox && relatedBox && priorityBox);
      assert.equal(plannedBox.y, actualBox.y);
      assert.ok(Math.abs(plannedBox.width - actualBox.width) < 1);
      assert.ok(Math.abs(priorityBox.x - ownerBox.x) < 1 && Math.abs(priorityBox.width - ownerBox.width) < 1);
      assert.ok(Math.abs(plannedBox.x - supportBox.x) < 1 && Math.abs(plannedBox.width - supportBox.width) < 1);
      assert.ok(Math.abs(actualBox.x - relatedBox.x) < 1 && Math.abs(actualBox.width - relatedBox.width) < 1);
      mkdirSync(".artifacts/task-summary", { recursive: true });
      await page.screenshot({ path: ".artifacts/task-summary/dates-desktop.png" });
      await page.locator('[data-detail-tab="plan"]').click();
      const matrixBox = await page.getByRole("region", { name: "兼容矩阵" }).boundingBox();
      const fieldsBox = await page.locator("#detail-plan-panel .detail-page-fields").boundingBox();
      assert.ok(matrixBox && fieldsBox && Math.abs(matrixBox.width - fieldsBox.width) < 1, "icon-only matrix keeps the previous full content width");
      await page.screenshot({ path: ".artifacts/task-summary/matrix-desktop.png" });
      await page.locator('[data-detail-tab="execute"]').click();
      await page.setViewportSize({ width: 390, height: 844 });
      await planned.scrollIntoViewIfNeeded();
      const mobilePlanned = await planned.boundingBox();
      const mobileActual = await actual.boundingBox();
      assert.ok(mobilePlanned && mobileActual);
      assert.equal(mobilePlanned.x, mobileActual.x);
      assert.ok(mobileActual.y >= mobilePlanned.y + mobilePlanned.height);
      assert.equal(await page.locator("#stream-body").evaluate(element => element.scrollWidth <= element.clientWidth), true);
      await page.screenshot({ path: ".artifacts/task-summary/dates-mobile.png" });

      await planned.fill("");
      await actual.fill("");
      await page.locator("#save-state").click();
      await page.waitForFunction(() => document.querySelector("#detail-feedback")?.textContent?.endsWith("任务状态已保存"));
      assert.equal(await page.locator('[data-detail-platform="studio-ios"][aria-pressed="true"]').count(), 1);
      assert.equal(await planned.inputValue(), "");
      assert.equal(await actual.inputValue(), "");
      assert.equal(board.candidates[0]!.plannedCompletionDate, undefined);
      assert.equal(board.candidates[0]!.actualCompletionDate, undefined);
      await switchPlatform(page, "android", "execute");
      assert.equal(await planned.inputValue(), "");
      assert.equal(await actual.inputValue(), "");
      await page.locator('[data-detail-tab="plan"]').click();
      const mobileMatrix = await page.getByRole("region", { name: "兼容矩阵" }).boundingBox();
      assert.ok(mobileMatrix && mobileMatrix.x >= 0 && mobileMatrix.x + mobileMatrix.width <= 390);
      assert.equal(await page.locator("#stream-body").evaluate(element => element.scrollWidth <= element.clientWidth), true);
      await page.screenshot({ path: ".artifacts/task-summary/matrix-mobile.png" });
      assert.deepEqual(errors, []);
    } finally { await context.close(); }
  });

  it("keeps platform completion independent of unfinished peers", async () => {
    const { page, context, board, writes, errors } = await fixture();
    try {
      await page.locator("#task-progress-status-select .custom-select-trigger").click();
      await page.locator('#task-progress-status-select [data-value="completed"]').click();
      await page.locator("#save-state").click(); await page.locator("#advance-stage:enabled").waitFor();
      assert.equal(writes.at(-1)?.targetId, "studio-ios");
      assert.equal(board.candidates[0]!.targetProgress!["studio-android"]!.progressStatus, "in-progress");
      await switchPlatform(page, "android", "execute");
      assert.equal(await page.locator("#advance-stage").isDisabled(), true);
      await switchPlatform(page, "ios", "execute");
      assert.equal(await page.locator("#advance-stage").isEnabled(), true);
      assert.deepEqual(errors, []);
    } finally { await context.close(); }
  });

  it("reports a successful save separately from refresh failure and protects unsaved changes on Escape", async () => {
    const { page, context, flags, writes, errors } = await fixture();
    try {
      await page.locator("#task-progress-status-select .custom-select-trigger").click();
      await page.locator('#task-progress-status-select [data-value="blocked"]').click();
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
    const { page, context, board, service, advances, errors } = await fixture();
    try {
      await page.locator("#task-progress-status-select > button").click();
      await page.locator('#task-progress-status-options [data-value="completed"]').click();
      await page.locator("#save-state").click();
      await page.locator("#advance-stage:enabled").waitFor();
      board.candidates = [await updatePlatformStatuses(service, board.candidates[0]!.id, { progressStatus: "completed" })];
      await refresh(page);
      await page.locator("#advance-stage:enabled").waitFor();
      const frame = await stableFrame(page);
      await page.locator("#advance-stage").click();
      await page.waitForFunction(() => document.querySelector("#detail-feedback")?.textContent?.endsWith("当前平台已推进至下一阶段"));
      assert.equal(advances.length, 1);
      assert.equal(board.candidates[0]?.targetProgress?.["studio-ios"]?.currentProgress, "pre-release-running");
      assert.equal(board.candidates[0]?.targetProgress?.["studio-android"]?.currentProgress, "test-running");
      assert.equal(await page.locator("#task-progress").inputValue(), "pre-release-running");
      board.candidates[0]!.title = '多平台回归 <img src=x onerror="alert(1)"> ' + "设备连接验证".repeat(12);
      await refresh(page);
      assert.equal(await page.locator("#evidence-title img").count(), 0);
      assert.equal(await page.locator("#evidence-title").getAttribute("title"), board.candidates[0]!.title);
      assert.deepEqual(await stableFrame(page), frame);
      await page.setViewportSize({ width: 390, height: 844 });
      await page.locator('[data-detail-tab="execute"]').focus();
      await page.keyboard.press("ArrowRight");
      assert.equal(await page.locator('[data-detail-tab="requirement"]').getAttribute("aria-selected"), "true");
      assert.equal(await page.locator("#detail-requirement .detail-attachment-head h3").textContent(), "附件上传");
      await page.keyboard.press("ArrowRight");
      assert.equal(await page.locator('[data-detail-tab="files"]').getAttribute("aria-selected"), "true");
      await page.keyboard.press("ArrowRight");
      assert.equal(await page.locator('[data-detail-tab="plan"]').getAttribute("aria-selected"), "true");
      assert.deepEqual(errors, []);
    } finally { await context.close(); }
  });

  it("uses the same configured people for every task assignment and preserves multiple choices after a failed submission", async () => {
    const { page, context, flags, creations, errors } = await fixture();
    try {
      await page.locator("#close-evidence").click();
      await page.locator("#new-candidate").click();
      await page.locator("#project-id-select .custom-select-trigger").click();
      await page.locator("#project-id-select [data-value]").first().click();
      await page.locator("#candidate-title").fill("人员选择回归");
      assert.equal(creations.length, 0);
      assert.notEqual(await page.locator("#candidate-owner-select .custom-select-trigger").getAttribute("aria-invalid"), "true", "主责可暂不分配");
      await page.locator("#candidate-owner-select .custom-select-trigger").click();
      assert.deepEqual(await page.locator("#candidate-owner-options .select-option-copy > span").allTextContents(), ["待分配", "李璇", "林悦", "王浩", "陈晨"]);
      mkdirSync(".artifacts/detail-cleanup", { recursive: true });
      await page.screenshot({ path: ".artifacts/detail-cleanup/new-task-personnel.png" });
      await page.locator('#candidate-owner-select input[type="search"]').fill("林");
      await page.keyboard.press("ArrowDown");
      await page.keyboard.press("Enter");
      assert.equal(await page.locator("#candidate-owner").inputValue(), "tester-1");
      await page.locator("#candidate-supports-select .custom-select-trigger").click();
      await page.locator('#candidate-supports-options [data-person-id="tester-1"]').click();
      await page.locator('#candidate-supports-options [data-person-id="tester-2"]').click();
      assert.equal(await page.locator('#candidate-supports-options [aria-selected="true"]').count(), 2);
      await page.locator("#candidate-supports-select [data-personnel-done]").click();
      await page.locator("#candidate-developers-select .custom-select-trigger").click();
      assert.deepEqual(await page.locator("#candidate-developers-options .select-option-copy > span").allTextContents(), ["李璇", "林悦", "王浩", "陈晨"]);
      await page.locator('#candidate-developers-options [data-person-id="developer-1"]').click();
      await page.locator('#candidate-developers-options [data-person-id="developer-2"]').click();
      await page.keyboard.press("Escape");
      assert.equal(await page.locator("#modal").isVisible(), true);
      assert.equal(await page.locator(".personnel-menu:popover-open").count(), 0);
      flags.failCreate = true;
      await page.locator('#candidate-form button[type="submit"]').click();
      await page.waitForFunction(() => document.querySelector("#notice .notice-message")?.textContent?.endsWith("创建暂时失败"));
      assert.equal(await page.locator("#candidate-title").inputValue(), "人员选择回归");
      assert.deepEqual(await page.locator("#candidate-supports-select .select-selected-tag > span").allTextContents(), ["林悦", "陈晨"]);
      flags.failCreate = false;
      await page.locator('#candidate-form button[type="submit"]').click();
      await page.locator("#modal").waitFor({ state: "hidden" });
      assert.equal(creations.length, 2);
      assert.equal(creations[1]!.owner, "林悦");
      assert.deepEqual(JSON.parse(creations[1]!.testSupports!), ["林悦", "陈晨"]);
      assert.deepEqual(JSON.parse(creations[1]!.developers!), ["王浩", "李璇"]);
      await page.locator("#new-candidate").click();
      assert.equal(await page.locator("#candidate-owner").inputValue(), "");
      assert.equal(await page.locator("#candidate-supports").inputValue(), "[]");
      assert.deepEqual(errors, []);
    } finally { await context.close(); }
  });

  it("syncs personnel additions and deletions from settings and handles an empty eligible list", async () => {
    const { page, context, board, service, errors } = await fixture();
    try {
      await page.locator("#close-evidence").click();
      await page.locator('.platform-sidebar a[href="#settings"]').click();
      await page.locator("#settings-personnel > summary").click();
      await page.locator("#personnel-add").click();
      await page.locator("#personnel-name").fill("周宁");
      await page.locator("#personnel-query").click();
      await Promise.all([
        page.waitForResponse(response => response.url().endsWith("/api/v1/management/board")),
        page.locator('#personnel-form button[type="submit"]').click(),
      ]);
      const added = board.personnel!.find(person => person.name === "周宁")!;
      await page.locator("#new-candidate").click();
      await page.locator("#candidate-owner-select .custom-select-trigger").click();
      await page.locator(`#candidate-owner-options [data-person-id="${added.id}"]`).click();
      await page.locator("#candidate-title").fill("保留草稿");
      await service.deletePersonnel(added.id);
      board.personnel = board.personnel!.filter(person => person.id !== added.id);
      await refresh(page);
      await page.waitForFunction(() => (document.querySelector("#candidate-owner") as HTMLInputElement).value === "");
      assert.equal(await page.locator("#candidate-title").inputValue(), "保留草稿");
      await page.locator("#cancel-modal").click();
      assert.equal(await page.locator(`[data-personnel-delete="${added.id}"]`).count(), 0, "settings must also remove a person deleted elsewhere");
      await page.locator('[data-personnel-entry="person:tester-2"]').getByRole("button", { name: /^管理 / }).click();
      await page.locator('[data-personnel-delete="tester-2"]').click();
      await Promise.all([
        page.waitForResponse(response => response.url().endsWith("/api/v1/management/board")),
        page.locator("#confirm-accept").click(),
      ]);
      await page.locator("#new-candidate").click();
      await page.locator("#candidate-owner-select .custom-select-trigger").click();
      assert.equal(await page.locator(`#candidate-owner-options [data-person-id="${added.id}"]`).count(), 0);
      assert.equal(await page.locator('#candidate-owner-options [data-person-id="tester-2"]').count(), 0);
      await page.keyboard.press("Escape");
      board.personnel = [];
      await refresh(page);
      await page.locator("#candidate-owner-select .custom-select-trigger").click();
      assert.deepEqual(await page.locator("#candidate-owner-options [role=option]").allTextContents(), ["待分配"]);
      assert.deepEqual(errors, []);
    } finally { await context.close(); }
  });

  it("shows labeled DingTalk candidates before saving an ambiguous personnel name", async () => {
    const { page, context, board, errors } = await fixture();
    try {
      await page.locator("#close-evidence").click();
      await page.locator('.platform-sidebar a[href="#settings"]').click();
      await page.locator("#settings-personnel > summary").click();
      await page.locator("#personnel-add").click();
      await page.locator("#personnel-name").fill("林泽");
      await page.locator("#personnel-query").click();
      await page.locator("#personnel-match-picker").waitFor({ state: "visible" });
      assert.match((await page.locator("#personnel-match-picker").textContent())!, /质量中心/);
      assert.match((await page.locator("#personnel-match-picker").textContent())!, /后端工程师/);
      assert.equal(await page.locator("#personnel-match-confirm").isDisabled(), true, "ambiguous identities require an explicit selection");
      assert.equal(await page.locator('input[name="contact"]').count(), 2);
      await page.locator('input[name="contact"]').nth(1).check();
      assert.match((await page.locator('.personnel-match-option[data-selected="true"]').textContent())!, /研发中心/);
      await page.locator("#personnel-match-confirm").click();
      await page.locator("#personnel-add-modal").waitFor({ state: "detached" });
      assert.equal(board.personnel!.find(person => person.userId === "lin-z-b")?.name, "林泽");
      assert.deepEqual(errors, []);
    } finally { await context.close(); }
  });

  it("folds settings independently and keeps the personnel dialog within desktop and mobile bounds", async () => {
    const { page, context, errors } = await fixture();
    try {
      await page.locator("#close-evidence").click();
      await page.locator('.platform-sidebar a[href="#settings"]').click();
      for (const viewport of [{ width: 1366, height: 768 }, { width: 390, height: 844 }]) {
        await page.setViewportSize(viewport);
        await page.locator("#settings-platform > summary").click({ position: { x: 40, y: 20 } });
        assert.equal(await page.locator("#targets").isVisible(), true);
        await page.locator("#personnel-add").click();
        assert.equal(await page.locator("#settings-personnel").evaluate(node => (node as HTMLDetailsElement).open), false, "opening a dialog must not expand the background section");
        await page.locator("#personnel-name").fill("待添加人员");
        assert.equal(await page.locator("#personnel-role-select").count(), 0);
        await page.keyboard.press("Escape");
        assert.equal(await page.locator("#personnel-add-modal").count(), 0);
        assert.equal(await page.locator(".select-popover:popover-open").count(), 0);
        assert.equal(await page.locator("#personnel-add").evaluate(node => node === document.activeElement), true);
        await page.locator("#settings-platform > summary").click({ position: { x: 40, y: 20 } });
        assert.equal(await page.locator("#targets").isVisible(), false);
        await page.locator("#settings-personnel > summary").click({ position: { x: 40, y: 20 } });
        assert.equal(await page.locator("#personnel-list").isVisible(), true);
        await page.locator("#settings-personnel > summary").click({ position: { x: 40, y: 20 } });
        assert.equal(await page.locator("#personnel-list").isVisible(), false);
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      }
      assert.deepEqual(errors, []);
    } finally { await context.close(); }
  });

  it("starts data settings with every section collapsed", async () => {
    const { page, context, errors } = await fixture();
    try {
      await page.locator("#close-evidence").click();
      await page.locator('.platform-sidebar a[href="#settings"]').click();
      assert.equal(await page.locator("#settings-platform").evaluate(element => (element as HTMLDetailsElement).open), false);
      assert.equal(await page.locator("#settings-personnel").evaluate(element => (element as HTMLDetailsElement).open), false);
      assert.equal(await page.locator("#targets").isVisible(), false);
      assert.equal(await page.locator("#personnel-form").isVisible(), false);
      assert.deepEqual(errors, []);
    } finally { await context.close(); }
  });

  it("remembers each settings section through board refresh, navigation and page reload", async () => {
    const { page, context, errors } = await fixture();
    try {
      await page.locator("#close-evidence").click();
      await page.locator('.platform-sidebar a[href="#settings"]').click();
      assert.equal(await page.locator("#targets").isVisible(), false);
      await page.locator("#settings-platform > summary").click();
      assert.equal(await page.locator("#targets").isVisible(), true);
      await page.locator("#settings-platform > summary").click();
      await page.waitForFunction(() => localStorage.getItem("relayhub.settings.section.v2.platform") === "collapsed");
      await refresh(page);
      assert.equal(await page.locator("#targets").isVisible(), false);
      await page.evaluate(() => { location.hash = "overview"; });
      await page.locator('.platform-sidebar a[href="#settings"]').click();
      assert.equal(await page.locator("#targets").isVisible(), false);
      await page.reload({ waitUntil: "networkidle" });
      assert.equal(await page.locator("#targets").isVisible(), false);
      assert.equal(await page.locator("#personnel-form").isVisible(), false);
      await page.locator("#settings-personnel > summary").click();
      assert.equal(await page.locator("#personnel-list").isVisible(), true);
      await page.locator("#settings-personnel > summary").click();
      assert.equal(await page.locator("#personnel-list").isVisible(), false);
      await page.waitForFunction(() => localStorage.getItem("relayhub.settings.section.v2.personnel") === "collapsed");
      await page.reload({ waitUntil: "networkidle" });
      assert.equal(await page.locator("#targets").isVisible(), false);
      assert.equal(await page.locator("#personnel-form").isVisible(), false);
      assert.deepEqual(errors, []);
    } finally { await context.close(); }
  });

  it("keeps long personnel lists visible above the scrolling form on desktop and mobile", async () => {
    const { page, context, board, errors } = await fixture();
    try {
      board.personnel = Array.from({ length: 30 }, (_, index) => ({ id: `person-${index}`, name: index === 0 ? '<img src=x onerror="alert(1)"> 姓名' : `测试人员 ${index + 1}`, role: "tester", userId: `u${index}`, enabled: true, createdAt: "2026-11-20", updatedAt: "2026-11-20" }));
      await refresh(page);
      await page.locator("#close-evidence").click();
      for (const viewport of [{ width: 1366, height: 768 }, { width: 390, height: 844 }]) {
        await page.setViewportSize(viewport);
        await page.locator("#new-candidate").click();
        const dialog = await page.locator("#modal .modal").boundingBox();
        await page.locator("#candidate-supports-select .custom-select-trigger").click();
        const menu = page.locator("#candidate-supports-select .personnel-menu");
        assert.equal(await menu.locator("img").count(), 0);
        const bounds = await menu.boundingBox();
        assert.ok(bounds && bounds.y >= 0 && bounds.y + bounds.height <= viewport.height);
        await page.keyboard.press("ArrowDown");
        await page.keyboard.press("End");
        const lastPersonId = await menu.locator("[role=option]").last().getAttribute("data-person-id");
        await page.keyboard.press("Enter");
        assert.equal(await page.locator("#candidate-supports").inputValue(), JSON.stringify([lastPersonId]));
        await menu.locator("[data-personnel-done]").click({ trial: true });
        const footerHit = await menu.locator("[data-personnel-done]").evaluate(button => { const rect = button.getBoundingClientRect(); const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2); return { visible: button.contains(hit), bounds: rect.toJSON() }; });
        assert.equal(footerHit.visible, true, JSON.stringify({ viewport, footerHit }));
        assert.deepEqual(await page.locator("#modal .modal").boundingBox(), dialog);
        await page.keyboard.press("Escape");
        assert.equal(await page.locator("#modal").isVisible(), true);
        await page.locator("#cancel-modal").click();
        assert.equal(await page.locator(".personnel-menu:popover-open").count(), 0);
      }
      assert.deepEqual(errors, []);
    } finally { await context.close(); }
  });
});
