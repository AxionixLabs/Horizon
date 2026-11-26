import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, readFile } from "node:fs/promises";
import test from "node:test";
import { chromium } from "playwright-core";
import { editableReportContent } from "../../src/test-reports/content.js";
import { flowActor, releaseFlowHttp } from "../helpers/release-flow-http.js";
import { prepareTaskStage } from "../helpers/release-testing-fixture.js";
import { ReleaseTestingService } from "../../src/release-testing/service.js";
import { fulfillFrontend } from "../helpers/frontend-route.js";
import { holdReportSignature, finishReportSignature } from "../helpers/report-signing-browser.js";

const executablePath = [chromium.executablePath(), "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "C:/Program Files/Google/Chrome/Application/chrome.exe", "/usr/bin/chromium"].find(existsSync);
function deferredAction() {
  let resolve!: () => void;
  const promise = new Promise<void>(done => { resolve = done; });
  return { promise, resolve };
}
async function fixture() {
  const f = await releaseFlowHttp([{ id: 1001, product: 18, title: "弱网恢复后灯效显示延迟", priority: 2, severity: 2, status: "active", resolution: "", owner: "开发一", openedAt: Date.now() }]);
  const task = await f.create(undefined, "Home V2.6.0 · 设备连接与灯效回归");
  await f.update(task.id, { requirement: { source: "text", summary: "验证设备连接、场景切换与弱网恢复，覆盖 Android、iOS 和 Server" } });
  await prepareTaskStage(new ReleaseTestingService(f.repository), task.id, { progress: "install-running", progressStatus: "completed" });
  const browser = await chromium.launch({ executablePath, headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, reducedMotion: "reduce" });
  const page = await context.newPage(); page.setDefaultTimeout(12000);
  const flags = { actor: "root", loseGenerate: false, loseSign: false, failSign: false, failRead: false, signPosts: 0, generatePosts: 0, contentPosts: 0, loseContent: false, failContent: false, generateGate: undefined as Promise<void> | undefined,
    returnPosts: 0, failReturn: false, loseReturn: false, returnGate: undefined as Promise<void> | undefined };
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  await context.setExtraHTTPHeaders({ "x-test-actor": "root" });
  await context.route("**/*", async route => {
    const path = new URL(route.request().url()).pathname, method = route.request().method();
    if (path === "/api/v1/auth/me") { const user = flowActor(flags.actor); return route.fulfill({ json: { user, permissions: user.permissions, groups: [] } }); }
    if (flags.failRead && method === "GET" && path.startsWith("/api/v1/test-reports") && !path.endsWith("/page")) return route.fulfill({ status: 503, json: { error: "报告暂时无法读取" } });
    if (method === "PATCH" && path.endsWith("/content")) {
      flags.contentPosts++;
      if (flags.failContent) { flags.failContent = false; return route.fulfill({ status: 503, json: { error: "正文保存暂未完成，请重试" } }); }
      if (flags.loseContent) { flags.loseContent = false; const response = await route.fetch(); assert.ok(response.ok()); return route.abort("failed"); }
    }
    if (method === "POST" && path.startsWith("/api/v1/test-reports")) {
      if (path.endsWith("/return")) {
        flags.returnPosts++;
        if (flags.returnGate) await flags.returnGate;
        if (flags.failReturn) { flags.failReturn = false; return route.fulfill({ status: 503, json: { error: "打回暂未完成，请重试" } }); }
        if (flags.loseReturn) { flags.loseReturn = false; const response = await route.fetch(); assert.ok(response.ok()); return route.abort("failed"); }
        return route.continue();
      }
      const signing = path.endsWith("/sign");
      if (signing) flags.signPosts++; else flags.generatePosts++;
      if (!signing && flags.generateGate) await flags.generateGate;
      if (signing && flags.failSign) { flags.failSign = false; return route.fulfill({ status: 503, json: { error: "签发结果暂不可用" } }); }
      if (signing ? flags.loseSign : flags.loseGenerate) {
        if (signing) flags.loseSign = false; else flags.loseGenerate = false;
        const response = await route.fetch(); assert.ok(response.ok()); return route.abort("failed");
      }
    }
    if (!await fulfillFrontend(route)) await route.continue();
  });
  const openTask = async () => { await page.goto(`${f.base}/management#tasks`, { waitUntil: "networkidle" }); if (!await page.locator("#evidence-modal").isVisible()) await page.locator('[data-platform-focus="home-android"]').click(); await page.locator('[data-detail-platform="home-android"]').click(); };
  return { ...f, task, browser, context, page, flags, errors, openTask, async cleanup() { await browser.close(); await f.close(); } };
}

test("task opens its report workspace without disturbing drafts, attachments or the active tab", { skip: !executablePath }, async () => {
  const f = await fixture();
  try {
    await f.advance(f.task.id); await f.generate(f.task.id);
    await f.openTask();
    assert.equal(await f.page.locator("#task-report-overview").count(), 0);
    await f.page.locator('[data-detail-tab="requirement"]').click();
    await f.page.locator("#requirement-summary").fill("保留当前尚未保存的需求草稿");
    await f.page.locator('#evidence-modal input[type="file"]').last().setInputFiles({ name: "draft.txt", mimeType: "text/plain", buffer: Buffer.from("attachment draft") });
    const before = await f.page.locator(".detail-header").boundingBox();
    const [reader] = await Promise.all([f.context.waitForEvent("page"), f.page.locator("#task-report-entry:enabled").click()]);
    await reader.waitForLoadState("networkidle");
    assert.match(reader.url(), /test-reports\/workspace\?candidateId=/);
    assert.equal(await reader.locator("#app-shell, #evidence-modal, iframe").count(), 0);
    assert.equal(await reader.locator(".rw-generate").isDisabled(), true);
    assert.match(await reader.locator(".rw-feedback").innerText(), /未保存/);
    await reader.locator("#sign-test-report:enabled").waitFor();
    assert.equal(await f.page.locator("#requirement-summary").inputValue(), "保留当前尚未保存的需求草稿");
    assert.equal(await f.page.locator('#evidence-modal input[type="file"]').last().evaluate(node => (node as HTMLInputElement).files?.length), 1);
    assert.equal(await f.page.locator('[data-detail-tab="requirement"]').getAttribute("aria-selected"), "true");
    assert.deepEqual(await f.page.locator(".detail-header").boundingBox(), before);
    await reader.close(); assert.deepEqual(f.errors, []);
  } finally { await f.cleanup(); }
});

test("report entry reflects readiness and read-only permissions while retaining its geometry", { skip: !executablePath }, async () => {
  const f = await fixture(), { page } = f;
  try {
    await f.openTask();
    const entry = page.locator("#task-report-entry");
    assert.equal(await entry.isDisabled(), true);
    const bounds = await entry.boundingBox();
    await f.advance(f.task.id); await page.reload(); await f.openTask();
    await page.locator("#task-report-entry:enabled").waitFor();
    assert.deepEqual(await entry.boundingBox(), bounds);
    f.flags.actor = "member"; await f.context.setExtraHTTPHeaders({ "x-test-actor": "member" });
    await page.reload(); await f.openTask();
    assert.equal(await entry.isDisabled(), true);
    await f.generate(f.task.id); await page.reload(); await f.openTask();
    const [reader] = await Promise.all([f.context.waitForEvent("page"), page.locator("#task-report-entry:enabled").click()]);
    await reader.waitForLoadState("networkidle");
    assert.equal(await reader.locator(".rw-generate").isDisabled(), true);
    assert.equal(await reader.locator("#sign-test-report").isDisabled(), true);
    assert.equal(await reader.locator(".rw-history-list a").count(), 1);
    assert.deepEqual(f.errors, []);
  } finally { await f.cleanup(); }
});

test("workspace generates a multi-platform report once, keeps history and stable responsive controls", { skip: !executablePath }, async () => {
  const f = await fixture(), { page } = f;
  try {
    await f.advance(f.task.id);
    await page.goto(`${f.base}/api/v1/test-reports/workspace?candidateId=${f.task.id}`);
    await page.locator(".rw-generate:enabled").waitFor();
    const action = page.locator(".rw-generate");
    assert.equal(await page.locator('.rw-targets input:checked').count(), 3, "all eligible platforms are selected initially");
    for (const input of await page.locator(".rw-targets input").all()) await input.uncheck();
    assert.equal(await action.isDisabled(), true);
    await page.locator("[data-workspace-generate]").evaluate(form => (form as HTMLFormElement).requestSubmit());
    assert.equal(f.flags.generatePosts, 0, "empty scope cannot submit");
    await page.locator('input[value="home-android"]').check(); await page.locator('input[value="home-ios"]').check();
    const geometry = () => page.locator(".rw-controls, .rw-generate, .rw-feedback, .rd-reading-layout").evaluateAll(nodes => nodes.map(el => {
      const { x, y, width, height } = el.getBoundingClientRect(); return { x, y, width, height };
    }));
    const before = await geometry();
    const gate = deferredAction(); f.flags.generateGate = gate.promise; f.setSourceFailure(true);
    await action.click(); await page.locator('.rw-generate[aria-busy="true"]').waitFor();
    assert.deepEqual(await geometry(), before);
    await page.locator("[data-workspace-generate]").evaluate(form => (form as HTMLFormElement).requestSubmit());
    gate.resolve(); f.flags.generateGate = undefined;
    await page.locator('.rw-feedback[data-error="true"]').waitFor();
    assert.deepEqual(await geometry(), before, "errors cannot move the controls");
    assert.equal(f.flags.generatePosts, 1);
    f.setSourceFailure(false); f.flags.loseGenerate = true;
    await action.click(); await page.locator("#sign-test-report:enabled").waitFor();
    assert.equal(f.flags.generatePosts, 2, "lost POST response is recovered by reading, never replayed");
    const first = (await f.reports.findLatestReport(f.task.id))!;
    assert.deepEqual(first.targetIds?.slice().sort(), ["home-android", "home-ios"]);
    await f.update(f.task.id, { requirement: { source: "text", summary: "更新后的多平台回归范围" } });
    await page.locator('input[value="home-server"]').uncheck();
    await action.click(); await page.waitForFunction(() => document.querySelectorAll(".rw-history-list a").length === 2);
    const second = (await f.reports.findLatestReport(f.task.id))!;
    assert.notEqual(second.id, first.id);
    assert.match(await page.locator(`[data-history-id="${first.id}"]`).innerText(), /已替换/);
    await mkdir(".artifacts/report-workspace", { recursive: true });
    for (const width of [1440, 1024, 768, 735, 620, 390, 320]) {
      await page.setViewportSize({ width, height: 1000 });
      for (const theme of ["light", "dark"]) {
        await page.evaluate(value => document.body.dataset.theme = value, theme);
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `no horizontal page overflow at ${width}/${theme}`);
        assert.equal(await action.evaluate(el => { const rect = el.getBoundingClientRect(); return rect.left >= 0 && rect.right <= innerWidth && rect.height === 40; }), true);
        await page.screenshot({ path: `.artifacts/report-workspace/generated-${width}-${theme}.png` });
      }
      const toggle = page.locator(".rw-history [data-report-menu]");
      if (await toggle.isVisible()) {
        assert.equal(await toggle.evaluate(el => { const row = el.getBoundingClientRect(), parent = el.closest("aside")!.getBoundingClientRect(); return row.top >= parent.top && row.bottom <= parent.bottom; }), true, "history toggle stays within its navigation row");
        const rect = await page.locator(".rd-reading-content").boundingBox();
        await toggle.click();
        assert.deepEqual(await page.locator(".rd-reading-content").boundingBox(), rect, "history menu overlays rather than moving the report");
        assert.equal(await page.locator("[data-workspace-history]").isVisible(), true);
        await toggle.click();
      }
    }
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.locator(`[data-history-id="${first.id}"] a`).click();
    await page.waitForLoadState("networkidle");
    assert.equal(await page.locator("#sign-test-report").isDisabled(), true, "replaced report is read-only");
    assert.equal(await page.locator("[data-report-edit]").isDisabled(), true);
    await page.locator(`[data-history-id="${second.id}"] a`).click();
    await page.locator("[data-report-edit]:enabled").click();
    await page.locator('[name="conclusion"]').fill("工作页内修正后的结论");
    await page.getByRole("button", { name: "保存修正", exact: true }).click();
    await page.locator(".rd-editor-dialog").waitFor({ state: "hidden" });
    assert.equal(await page.locator(".rw-history-list a").count(), 2, "content refresh retains the workspace history");
    assert.match(await page.locator(".rd-conclusion-body").innerText(), /工作页内修正后的结论/);
    await page.locator("#sign-test-report").click(); await holdReportSignature(page); await finishReportSignature(page);
    await page.locator(`[data-history-id="${second.id}"]`).getByText("已签发", { exact: true }).waitFor();
    assert.equal(await page.locator('input[value="home-android"]').isDisabled(), true);
    assert.equal(await page.locator('input[value="home-ios"]').isDisabled(), true);
    assert.equal(await page.locator('input[value="home-server"]').isDisabled(), false, "uncovered platform remains available");
    assert.deepEqual(f.errors, []);
  } finally { await f.cleanup(); }
});

test("workspace bounds a long history and long titles without stretching the document or moving it when navigation opens", { skip: !executablePath }, async () => {
  const f = await fixture(), { page } = f;
  try {
    await f.update(f.task.id, { title: "跨平台回归与兼容验证".repeat(10) });
    await f.advance(f.task.id);
    const first = await f.generate(f.task.id);
    for (let version = 2; version <= 36; version++) await f.reports.saveReport({ ...structuredClone(first), id: `history-fixture-${version}`, version, generatedAt: new Date(Date.parse(first.generatedAt) + version * 1000).toISOString() });
    await page.goto(`${f.base}/api/v1/test-reports/workspace?candidateId=${f.task.id}`);
    await page.locator(".rw-generate:enabled").waitFor();
    assert.equal(await page.locator(".rw-history-list a").count(), 36);
    assert.equal(await page.locator(".rw-history .rd-sidebar-inner").evaluate(el => el.scrollHeight > el.clientHeight && el.clientHeight < innerHeight), true);
    await page.locator(".rw-history-list a").last().scrollIntoViewIfNeeded();
    assert.equal(await page.evaluate(() => scrollY), 0, "scrolling historical versions stays inside its own column");
    await page.setViewportSize({ width: 320, height: 740 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    const toggle = page.locator(".rw-history [data-report-menu]");
    await toggle.scrollIntoViewIfNeeded();
    const rect = await page.locator(".rd-reading-content").boundingBox();
    await toggle.click();
    assert.deepEqual(await page.locator(".rd-reading-content").boundingBox(), rect);
    assert.equal(await page.locator("[data-workspace-history]").evaluate(el => el.clientHeight <= innerHeight / 2 && el.scrollHeight > el.clientHeight), true);
    await page.keyboard.press("Escape");
    assert.equal(await toggle.getAttribute("aria-expanded"), "false");
    assert.deepEqual(f.errors, []);
  } finally { await f.cleanup(); }
});

test("standalone corrections persist BUG exclusions, recover lost responses, keep geometry and sign the corrected content", { skip: !executablePath }, async () => {
  const f = await fixture(), { page } = f;
  try {
    const project = (await f.repository.listProjects())[0]!;
    project.logoDataUrl = `data:image/png;base64,${(await readFile("frontend/assets/neewer.png")).toString("base64")}`;
    await f.repository.saveProject(project);
    await f.advance(f.task.id); const report = await f.generate(f.task.id);
    await page.goto(`${f.base}/api/v1/test-reports/${report.id}/page`);
    await page.locator("[data-report-edit]:enabled").waitFor();
    assert.equal(await page.locator('link[rel="icon"]').getAttribute("href"), project.logoDataUrl);
    assert.equal(await page.locator("[data-assessment], [data-review-bug]").count(), 0);
    await page.locator("[data-report-edit]").click();
    const editor = page.locator(".rd-editor-dialog"), save = editor.getByRole("button", { name: "保存修正", exact: true });
    await page.locator('[name="reportTitle"]').fill("设备连接回归 · 修正后报告");
    await page.locator('[name="conclusion"]').fill("全部目标已验证，保留已确认的风险说明。");
    await page.locator('[name="risks"]').fill("关注弱网恢复");
    await page.locator('[name="regressionScopeText"]').fill("登录、连接设备与灯光控制");
    await page.getByRole("button", { name: "新增内容", exact: true }).click();
    await page.locator(".rd-editor-version").last().locator("textarea").fill("灯光控制功能");
    await page.locator(".rd-editor-version").last().locator("input").fill("验证通过");
    await page.getByRole("button", { name: "删除缺陷 #1001", exact: true }).click();
    assert.equal(await page.locator("[data-content-bug-count]").innerText(), "保留 0 / 1 项");
    await mkdir(".artifacts/report-content", { recursive: true });
    for (const width of [1440, 390, 320]) {
      await page.setViewportSize({ width, height: 900 });
      for (const theme of ["light", "dark"]) {
        await page.evaluate(value => document.body.dataset.theme = value, theme);
        assert.equal(await editor.evaluate(el => el.scrollWidth <= el.clientWidth), true);
        assert.equal(await editor.evaluate(el => {
          const rect = el.getBoundingClientRect(), footer = el.querySelector("footer")!.getBoundingClientRect();
          return rect.left >= 0 && rect.right <= innerWidth && footer.bottom <= rect.bottom && footer.top >= rect.top;
        }), true);
        await page.screenshot({ path: `.artifacts/report-content/editor-${width}-${theme}.png` });
      }
    }
    const bounds = await editor.boundingBox(), footer = await editor.locator("footer").boundingBox();
    f.flags.failContent = true; await save.click();
    await page.locator("[data-content-error]").getByText("正文保存暂未完成，请重试", { exact: true }).waitFor();
    assert.deepEqual(await editor.boundingBox(), bounds); assert.deepEqual(await editor.locator("footer").boundingBox(), footer);
    assert.equal(await page.locator('[name="conclusion"]').inputValue(), "全部目标已验证，保留已确认的风险说明。");
    f.flags.loseContent = true;
    await page.locator("[data-content-form]").evaluate(form => { (form as HTMLFormElement).requestSubmit(); (form as HTMLFormElement).requestSubmit(); });
    await editor.waitFor({ state: "hidden" });
    assert.equal(f.flags.contentPosts, 2, "failed save and explicit retry only; lost response is never replayed");
    assert.equal(await page.locator("[data-report-ring-count]").innerText(), "0");
    assert.equal(await page.locator('[data-report-bug="1001"]').count(), 0);
    assert.match(await page.title(), /修正后报告/);
    assert.equal((await f.read(f.task.id)).releaseState, "pending-signature");
    await page.reload(); await page.locator("[data-report-edit-bugs]:enabled").click();
    await page.getByRole("button", { name: "恢复缺陷 #1001", exact: true }).click();
    await save.click(); await editor.waitFor({ state: "hidden" });
    assert.equal(await page.locator("[data-report-ring-count]").innerText(), "1");
    await page.locator("[data-report-edit]").click(); f.flags.loseContent = true;
    await save.click(); await editor.waitFor({ state: "hidden" });
    assert.equal(f.flags.contentPosts, 4, "a no-op save with a lost response also reconciles without replay");
    assert.equal((await f.reports.findReport(report.id))?.contentHistory?.length, 2);
    await page.locator('[data-report-bug="1001"]').click();
    assert.match(await page.locator("[data-report-bug-title]").innerText(), /弱网恢复/);
    await page.getByRole("button", { name: "关闭缺陷详情" }).click();
    await page.locator("[data-report-versions]").click();
    await page.locator(".rd-version-record blockquote").first().waitFor();
    assert.match(await page.locator(".rd-version-record").innerText(), /删除缺陷：#1001/);
    assert.match(await page.locator(".rd-version-record").innerText(), /恢复缺陷：#1001/);
    await page.getByRole("button", { name: "关闭版本记录" }).click();
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.locator("#sign-test-report").click(); f.flags.loseSign = true;
    await page.locator("[data-sign-form]").evaluate(form => { (form as HTMLFormElement).requestSubmit(); });
    assert.equal(f.flags.signPosts, 0);
    await holdReportSignature(page); await page.locator(".rd-seal").waitFor(); await finishReportSignature(page);
    assert.equal(f.flags.signPosts, 1);
    assert.equal((await f.read(f.task.id)).releaseState, "pending-release");
    assert.equal(await page.locator("[data-report-edit]").isDisabled(), true);
    assert.equal(await page.locator("[data-report-edit-bugs]").isDisabled(), true);
    await page.screenshot({ path: ".artifacts/report-content/corrected-report.png" });
    assert.deepEqual(f.errors, []);
  } finally { await f.cleanup(); }
});

test("old snapshots, read failures and concurrent corrections cannot be signed or overwrite unsaved drafts", { skip: !executablePath }, async () => {
  const f = await fixture();
  const { page, flags } = f;
  try {
    await f.advance(f.task.id); const report = await f.generate(f.task.id);
    const link = `${f.base}/api/v1/test-reports/${report.id}/page`;
    await page.goto(link); await page.locator("#sign-test-report:enabled").waitFor();
    await page.locator("[data-report-edit]:enabled").click();
    await page.locator('textarea[name="conclusion"]').fill("当前窗口未保存的正文");
    await f.json(`/api/v1/test-reports/${report.id}/content`, "PATCH", { ...editableReportContent(report), conclusion: "另一个窗口已保存", expectedRevision: 0 });
    await page.getByRole("button", { name: "保存修正", exact: true }).click();
    await page.getByRole("button", { name: "保存修正", exact: true }).isDisabled();
    await page.waitForFunction(() => document.querySelector("[data-content-error]")?.textContent?.includes("变化") || document.querySelector("[data-content-error]")?.textContent?.includes("更新"));
    assert.equal(await page.locator('textarea[name="conclusion"]').inputValue(), "当前窗口未保存的正文");
    page.once("dialog", dialog => dialog.accept());
    await page.getByRole("button", { name: "关闭正文编辑", exact: true }).click();
    flags.failRead = true; await page.evaluate(() => dispatchEvent(new Event("focus")));
    await page.locator("[data-report-reload]").waitFor();
    assert.equal(await page.locator("#sign-test-report").isDisabled(), true);
    flags.failRead = false; await page.getByRole("button", { name: "重新读取", exact: true }).click();
    await page.locator("#sign-test-report:enabled").waitFor();
    await f.update(f.task.id, { title: "任务已变更" }); const replacement = await f.generate(f.task.id);
    await page.reload();
    await page.getByRole("link", { name: "打开最新报告", exact: true }).waitFor();
    assert.equal(await page.locator("#sign-test-report").isDisabled(), true);
    assert.match(page.url(), new RegExp(report.id));
    await page.getByRole("link", { name: "打开最新报告", exact: true }).click();
    assert.match(page.url(), new RegExp(replacement.id));
    flags.actor = "member"; await f.context.setExtraHTTPHeaders({ "x-test-actor": "member" });
    await page.reload();
    assert.equal(await page.locator("#sign-test-report").isDisabled(), true);
    assert.equal(await page.locator("[data-report-edit]").isDisabled(), true);
    assert.deepEqual(f.errors, []);
  } finally { await f.cleanup(); }
});

test("signature gesture uses stored branding, stays still on narrow screens, cancels safely, and retries only after a new hold", { skip: !executablePath }, async () => {
  const f = await fixture(), { page } = f;
  try {
    const project = (await f.repository.listProjects()).find(item => item.id === f.project.id)!;
    project.logoDataUrl = `data:image/png;base64,${(await readFile("frontend/assets/neewer.png")).toString("base64")}`;
    await f.repository.saveProject(project);
    await f.update(f.task.id, { submissions: Object.fromEntries(f.task.linkedTargets.map(id => [id, { version: "V2.6.0" }])) });
    await f.advance(f.task.id); const report = await f.generate(f.task.id);
    await page.goto(`${f.base}/api/v1/test-reports/${report.id}/page`);
    await page.locator("#sign-test-report:enabled").click();
    const dialog = page.locator(".rd-sign-dialog"), hold = page.locator("[data-sign-hold]");
    assert.equal(await page.locator(".rd-sign-project-logo").getAttribute("src"), project.logoDataUrl);
    assert.equal(await page.locator(".rd-sign-task").innerText(), f.task.title);
    assert.equal(await page.locator(".rd-sign-platform").count(), 3);
    assert.equal(await page.locator(".rd-sign-platform strong").first().innerText(), "V2.6.0");
    assert.doesNotMatch(await dialog.innerText(), /任务名称/);
    await page.waitForFunction(() => [...document.querySelectorAll<HTMLImageElement>(".rd-sign-dialog img")].every(img => img.complete && img.naturalWidth > 0));
    await mkdir(".artifacts/report-signing", { recursive: true });
    for (const width of [1440, 390, 320]) {
      await page.setViewportSize({ width, height: 1000 });
      await page.evaluate(dark => document.body.dataset.theme = dark ? "dark" : "light", width === 390);
      if (width === 320) await page.locator(".rd-sign-project h3").evaluate(el => { el.textContent = "Neewer Home 智能灯光与多设备协同控制平台"; });
      await hold.hover();
      const before = await dialog.boundingBox();
      await page.mouse.down(); await page.waitForTimeout(350);
      assert.equal(await dialog.getAttribute("data-sign-state"), "holding");
      assert.deepEqual(await dialog.boundingBox(), before);
      const layout = await dialog.evaluate(el => {
        const title = el.querySelector(".rd-sign-project")!.getBoundingClientRect(), ring = el.querySelector(".rd-sign-orbit")!.getBoundingClientRect();
        const button = el.querySelector("[data-sign-hold]")!.getBoundingClientRect(), label = el.querySelector("[data-sign-button-label]")!.getBoundingClientRect();
        return { noOverlap: title.bottom < ring.top, centered: Math.abs(button.x + button.width / 2 - label.x - label.width / 2) < .1, noOverflow: el.scrollWidth <= el.clientWidth };
      });
      assert.deepEqual(layout, { noOverlap: true, centered: true, noOverflow: true });
      await page.screenshot({ path: `.artifacts/report-signing/hold-${width}.png` });
      await page.mouse.up();
      assert.equal(await dialog.getAttribute("data-sign-state"), "idle");
      assert.equal(f.flags.signPosts, 0);
    }
    await hold.focus(); await page.keyboard.down("Space"); await page.waitForTimeout(100);
    await page.keyboard.press("Escape"); await page.keyboard.up("Space");
    assert.equal(await dialog.isVisible(), false);
    assert.equal(f.flags.signPosts, 0);
    await page.locator("#sign-test-report").click();
    await hold.focus(); await page.keyboard.down("Enter");
    await page.evaluate(() => window.dispatchEvent(new Event("blur")));
    await page.keyboard.up("Enter");
    assert.equal(await dialog.getAttribute("data-sign-state"), "idle");
    await hold.dispatchEvent("pointerdown", { pointerId: 4, pointerType: "touch", button: 0, isPrimary: true });
    assert.equal(await dialog.getAttribute("data-sign-state"), "holding");
    await hold.dispatchEvent("pointermove", { pointerId: 4, pointerType: "touch", clientX: -1, clientY: -1 });
    assert.equal(await dialog.getAttribute("data-sign-state"), "idle");
    assert.equal(f.flags.signPosts, 0);
    await f.json(`/api/v1/test-reports/${report.id}/content`, "PATCH", { ...editableReportContent(report), conclusion: "另一窗口修正结论", expectedRevision: 0 });
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await page.waitForFunction(() => document.querySelector("[data-sign-error]")?.textContent?.includes("正文或状态已变化"));
    assert.equal(await hold.isDisabled(), true);
    await page.getByRole("button", { name: "关闭签发确认", exact: true }).click();
    await page.locator("#sign-test-report").click();
    const baseline = await dialog.boundingBox();
    f.flags.failSign = true;
    await holdReportSignature(page);
    await page.waitForFunction(() => document.querySelector("[data-sign-error]")?.textContent === "签发结果暂不可用");
    assert.equal(f.flags.signPosts, 1);
    assert.equal(await dialog.getAttribute("data-sign-state"), "idle");
    assert.deepEqual(await dialog.boundingBox(), baseline);
    assert.equal((await f.read(f.task.id)).targetProgress!["home-android"]!.releaseState, "pending-signature");
    await page.screenshot({ path: ".artifacts/report-signing/failed-320.png" });
    await holdReportSignature(page);
    await page.locator('.rd-sign-dialog[data-sign-state="done"]').waitFor();
    assert.equal(f.flags.signPosts, 2);
    assert.match(await page.locator("[data-sign-receipt]").innerText(), /root · 已签发/);
    assert.deepEqual(await dialog.boundingBox(), baseline);
    await page.screenshot({ path: ".artifacts/report-signing/signed-320.png" });
    await finishReportSignature(page);
    assert.deepEqual(f.errors, []);
  } finally { await f.cleanup(); }
});


test("report review keeps stable space, returns with a reason and retains versions through overview revision", { skip: !executablePath }, async () => {
  const f = await fixture(), { page, flags } = f;
  try {
    await f.advance(f.task.id); const first = await f.generate(f.task.id);
    await page.goto(`${f.base}/api/v1/test-reports/${first.id}/page`);
    const action = page.locator("[data-report-return]");
    await action.filter({ visible: true }).waitFor();
    await page.locator("[data-report-return]:enabled").waitFor();
    const dialog = page.locator(".rd-return-dialog");
    const submit = dialog.getByRole("button", { name: "确认打回", exact: true });
    await mkdir(".artifacts/report-revisions", { recursive: true });
    for (const width of [1440, 390, 320]) {
      await page.setViewportSize({ width, height: 1000 });
      for (const theme of ["light", "dark"]) {
        await page.getByRole("button", { name: theme === "light" ? "亮色模式" : "暗色模式" }).click();
        await action.scrollIntoViewIfNeeded();
        assert.equal(await page.locator("[data-report-approval]").evaluate(el => el.scrollWidth <= el.clientWidth), true);
        await page.screenshot({ path: `.artifacts/report-revisions/workbench-${width}-${theme}.png` });
        await action.click();
        assert.equal(await submit.isDisabled(), true);
        assert.equal(await submit.evaluate(el => getComputedStyle(el).cursor), "not-allowed");
        assert.equal(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth), true);
        assert.equal(await dialog.evaluate(el => {
          const bounds = el.getBoundingClientRect(), footer = el.querySelector("footer")!.getBoundingClientRect();
          return footer.bottom <= bounds.bottom - 20;
        }), true, "dialog actions preserve their bottom padding");
        await page.screenshot({ path: `.artifacts/report-revisions/return-${width}-${theme}.png` });
        await dialog.getByRole("button", { name: "取消", exact: true }).click();
      }
    }
    await page.setViewportSize({ width: 1440, height: 1000 });
    await action.scrollIntoViewIfNeeded();
    const geometry = () => page.locator("[data-report-approval], .rd-feedback-row, #report-risk").evaluateAll(nodes => nodes.map(el => {
      const { x, y, width, height } = el.getBoundingClientRect(); return { x, y, width, height };
    }));
    const before = await geometry();
    await action.click();
    const dialogBefore = await dialog.boundingBox();
    const reason = "补充弱网恢复证据 <img src=x onerror=alert(1)>";
    await dialog.locator("textarea").fill(reason);
    const gate = deferredAction(); flags.returnGate = gate.promise; flags.failReturn = true;
    await submit.click();
    await page.waitForFunction(() => (document.querySelector('[data-return-form] button[type="submit"]') as HTMLButtonElement).disabled);
    assert.deepEqual(await dialog.boundingBox(), dialogBefore);
    gate.resolve(); flags.returnGate = undefined;
    await page.locator("[data-return-error]").getByText("打回暂未完成，请重试", { exact: true }).waitFor();
    assert.deepEqual(await dialog.boundingBox(), dialogBefore);
    assert.equal(await dialog.locator("textarea").inputValue(), reason);
    flags.loseReturn = true;
    await submit.click(); await dialog.waitFor({ state: "hidden" });
    assert.equal(flags.returnPosts, 2, "a lost response is reconciled without repeating the return");
    assert.equal(await action.isDisabled(), true);
    assert.equal(await page.locator("#sign-test-report").isDisabled(), true);
    assert.deepEqual(await geometry(), before, "returning a report does not shift the review area or later chapters");
    assert.equal(await page.locator(".rd-signoff-summary img").count(), 0, "return reasons are escaped");
    await page.screenshot({ path: ".artifacts/report-revisions/returned-desktop.png" });
    await page.locator("[data-report-versions]").click();
    await page.locator(".rd-version-record blockquote").waitFor();
    assert.match(await page.locator(".rd-version-record").innerText(), /已打回/);
    assert.equal(await page.locator(".rd-version-record blockquote img").count(), 0);
    await page.getByRole("button", { name: "关闭版本记录", exact: true }).click();
    const [taskPage] = await Promise.all([f.context.waitForEvent("page"), page.locator("[data-report-revise]").click()]);
    const [workspacePage] = await Promise.all([f.context.waitForEvent("page"), taskPage.locator("#task-report-entry:enabled").click()]);
    await workspacePage.locator(".rw-generate:enabled").click();
    await workspacePage.locator("#sign-test-report:enabled").waitFor();
    await workspacePage.close();
    const next = (await f.reports.findLatestReport(f.task.id))!;
    assert.equal(next.version, 2);
    assert.equal(page.url(), `${f.base}/api/v1/test-reports/${first.id}/page`, "new snapshots never silently replace the document being read");
    await taskPage.close(); await page.evaluate(() => dispatchEvent(new Event("focus")));
    await page.getByRole("link", { name: "打开最新报告", exact: true }).waitFor();
    await page.locator("[data-report-versions]").click();
    await page.waitForFunction(() => document.querySelectorAll(".rd-version-record").length === 2);
    await page.screenshot({ path: ".artifacts/report-revisions/version-history.png" });
    assert.match(await page.locator(".rd-version-record").last().innerText(), /补充弱网恢复证据/);
    assert.deepEqual(f.errors, []);
  } finally { await f.cleanup(); }
});
