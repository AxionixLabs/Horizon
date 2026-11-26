import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, readFile } from "node:fs/promises";
import test from "node:test";
import { chromium } from "playwright-core";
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
  const flags = { actor: "root", loseGenerate: false, loseSign: false, failSign: false, failRead: false, signPosts: 0, generatePosts: 0, reviewPosts: 0, loseReview: false, generateGate: undefined as Promise<void> | undefined,
    returnPosts: 0, failReturn: false, loseReturn: false, returnGate: undefined as Promise<void> | undefined };
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  await context.setExtraHTTPHeaders({ "x-test-actor": "root" });
  await context.route("**/*", async route => {
    const path = new URL(route.request().url()).pathname, method = route.request().method();
    if (path === "/api/v1/auth/me") { const user = flowActor(flags.actor); return route.fulfill({ json: { user, permissions: user.permissions, groups: [] } }); }
    if (flags.failRead && method === "GET" && path.startsWith("/api/v1/test-reports") && !path.endsWith("/page")) return route.fulfill({ status: 503, json: { error: "报告暂时无法读取" } });
    if (method === "PUT" && path.endsWith("/review")) {
      flags.reviewPosts++;
      if (flags.loseReview) { flags.loseReview = false; const response = await route.fetch(); assert.ok(response.ok()); return route.abort("failed"); }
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

test("task opens a complete HTML report in a new tab; drafts and attachment selections stay in the task", { skip: !executablePath }, async () => {
  const f = await fixture();
  try {
    await f.openTask();
    f.setSourceFailure(true);
    await f.page.locator("#advance-stage").click();
    assert.equal(await f.page.locator("#task-report-entry").count(), 1, "report entry stays task-wide while a platform is selected");
    await f.page.locator("#detail-execute-tab").click();
    await f.page.locator("#task-report-entry:enabled").click();
    await f.page.locator(".task-report-scope-options").getByLabel("Android", { exact: true }).check();
    await f.page.locator("#generate-scoped-report").click();
    await f.page.getByRole("button", { name: "重试生成", exact: true }).waitFor();
    assert.equal((await f.read(f.task.id)).targetProgress!["home-android"]!.releaseState, "pending-signature");
    f.setSourceFailure(false); f.flags.loseGenerate = true;
    await f.page.locator("#generate-scoped-report").click();
    await f.page.locator(".task-report-overview-list a").waitFor();
    assert.equal(f.flags.generatePosts, 2, "a lost response is recovered without replaying generation");
    await f.page.locator('[data-detail-tab="requirement"]').click();
    await f.page.locator("#requirement-summary").fill("保留当前尚未保存的需求草稿");
    await f.page.locator('#evidence-modal input[type="file"]').last().setInputFiles({ name: "draft.txt", mimeType: "text/plain", buffer: Buffer.from("attachment draft") });
    await f.page.locator("#task-report-entry").click();
    assert.equal(await f.page.locator("#generate-scoped-report").isDisabled(), true, "unsaved drafts block generation but allow reading");
    const [reportPage] = await Promise.all([f.context.waitForEvent("page"), f.page.locator(".task-report-overview-list a").click()]);
    await reportPage.waitForLoadState("networkidle");
    assert.match(reportPage.url(), /\/api\/v1\/test-reports\/[^/]+\/page$/);
    assert.equal(await reportPage.locator("#app-shell, #evidence-modal, iframe").count(), 0);
    await reportPage.locator("#report-conclusion #sign-test-report:enabled").waitFor();
    assert.equal(await f.page.locator("#requirement-summary").inputValue(), "保留当前尚未保存的需求草稿");
    assert.equal(await f.page.locator('#evidence-modal input[type="file"]').last().evaluate(node => (node as HTMLInputElement).files?.length), 1);
    assert.equal(await f.page.locator("#evidence-modal").isVisible(), true);
    await reportPage.close();
    assert.equal(await f.page.locator('[data-detail-tab="execute"]').getAttribute("aria-selected"), "true");
    assert.deepEqual(f.errors, []);
  } finally { await f.cleanup(); }
});

test("overview report shortcut reflects permissions, readiness and existing reports without shifting the header", { skip: !executablePath }, async () => {
  const f = await fixture(), { page } = f;
  const openOverview = async () => { await f.openTask(); await page.locator("#detail-execute-tab").click(); };
  try {
    await openOverview();
    const entry = page.getByRole("button", { name: "测试报告", exact: true });
    await page.locator('.task-report-overview[aria-busy="false"]').waitFor();
    assert.equal(await page.getByRole("button", { name: /刷新报告状态|重新读取报告/ }).count(), 0, "overview uses page refresh and automatic synchronization");
    assert.equal(await entry.isDisabled(), true);
    assert.equal(await entry.evaluate(node => getComputedStyle(node).cursor), "not-allowed");
    assert.equal(await page.locator(".task-report-entry-arrow").count(), 0);
    const bounds = await entry.boundingBox();
    const disabledColor = await entry.evaluate(node => getComputedStyle(node).borderColor);
    await entry.hover();
    assert.equal(await entry.evaluate(node => getComputedStyle(node).borderColor), disabledColor, "disabled shortcut has no active hover style");
    await page.locator("#detail-requirement-tab").click();
    await entry.evaluate(node => (node as HTMLButtonElement).click());
    assert.equal(await page.locator("#detail-requirement-tab").getAttribute("aria-selected"), "true", "disabled shortcut cannot navigate");

    await f.advance(f.task.id);
    await page.reload(); await openOverview();
    await page.locator("#task-report-entry:enabled").waitFor();
    assert.deepEqual(await entry.boundingBox(), bounds, "availability cannot resize the header action");
    await page.locator("#detail-requirement-tab").click(); await entry.click();
    assert.equal(await page.locator("#detail-execute-tab").getAttribute("aria-selected"), "true");
    assert.equal(await page.locator("#generate-scoped-report").isVisible(), true);

    f.flags.actor = "member";
    await page.reload(); await openOverview();
    await page.locator('.task-report-overview[aria-busy="false"]').waitFor();
    assert.equal(await entry.isDisabled(), true, "read permission alone does not enable generation when no report exists");
    await f.generate(f.task.id);
    await page.reload(); await openOverview();
    await page.locator("#task-report-entry:enabled").waitFor();
    assert.equal(await page.locator("#generate-scoped-report").count(), 0);
    assert.equal(await page.locator(".task-report-overview-list a").count(), 1, "members can navigate to existing reports");
    const report = (await f.reports.findLatestReport(f.task.id))!;
    await f.sign(report.id, "root");
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await page.locator(".task-report-overview-list").getByText("已签发", { exact: true }).waitFor();
    assert.deepEqual(f.errors, []);
  } finally { await f.cleanup(); }
});

test("overview keeps generation, retries and print animations in stable controls", { skip: !executablePath }, async () => {
  const f = await fixture(), { page } = f;
  try {
    await f.advance(f.task.id);
    await f.openTask();
    assert.equal(await page.locator("#task-report-entry, #generate-scoped-report").count(), 2);
    assert.match(await page.locator("#advance-stage").innerText(), /待签发$/);
    assert.equal(await page.locator("#advance-stage").isDisabled(), true);
    await page.locator("#detail-execute-tab").click();
    await page.locator("#task-report-entry:enabled").click();
    const action = page.locator("#generate-scoped-report");
    await page.locator('.task-report-overview[aria-busy="false"]').waitFor();
    assert.equal(await action.isDisabled(), true, "a scope must be selected explicitly");
    assert.equal(await action.evaluate(el => getComputedStyle(el).cursor), "not-allowed");
    await action.evaluate(el => (el as HTMLButtonElement).click());
    assert.equal(f.flags.generatePosts, 0);
    await page.locator(".task-report-scope-options").getByLabel("Android", { exact: true }).check();
    f.flags.failRead = true;
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await page.getByRole("button", { name: "重新读取报告", exact: true }).waitFor();
    f.flags.failRead = false;
    await action.click();
    await page.getByRole("button", { name: "生成测试报告", exact: true }).waitFor();
    assert.equal(f.flags.generatePosts, 0, "read retries never generate a report");
    await mkdir(".artifacts/report-overview", { recursive: true });
    for (const width of [1440, 390, 320]) {
      await page.setViewportSize({ width, height: 1000 });
      await action.scrollIntoViewIfNeeded();
      for (const theme of ["blueprint", "paper", "ocean", "amber"]) {
        await page.evaluate(value => { document.documentElement.dataset.theme = value; }, theme);
        assert.equal(await action.evaluate(el => {
          const bounds = el.getBoundingClientRect();
          return [...el.children].every(child => { const rect = child.getBoundingClientRect(); return rect.left >= bounds.left && rect.right <= bounds.right; });
        }), true, `${theme}/${width}: icon and label fit inside the button`);
        assert.equal(await page.locator(".evidence-dialog").evaluate(el => el.scrollWidth > el.clientWidth + 1), false);
      }
      await page.emulateMedia({ reducedMotion: "no-preference" });
      const motion = await action.evaluate(el => ({ button: getComputedStyle(el).animationName, paper: getComputedStyle(el.querySelector("svg")!).animationName }));
      assert.deepEqual(motion, { button: "report-ready-beat", paper: "report-ready-paper" });
      assert.equal(await page.locator(".task-report-entry-arrow").count(), 0);
      await page.emulateMedia({ reducedMotion: "reduce" });
      assert.equal(await action.evaluate(el => getComputedStyle(el).animationName), "none");
      await page.screenshot({ path: `.artifacts/report-overview/ready-${width}.png` });
    }
    await page.setViewportSize({ width: 1440, height: 1000 });
    await action.scrollIntoViewIfNeeded();
    const geometry = () => page.locator(".evidence-dialog, .detail-header, .detail-footer, #generate-scoped-report, .task-report-feedback").evaluateAll(nodes => nodes.map(el => {
      const { x, y, width, height } = el.getBoundingClientRect(); return { x, y, width, height };
    }));
    const before = await geometry();
    const gate = deferredAction(); f.flags.generateGate = gate.promise;
    f.setSourceFailure(true);
    await action.click();
    await page.locator('#generate-scoped-report[aria-busy="true"]').waitFor();
    assert.deepEqual(await geometry(), before, "generation keeps all controls in place");
    assert.equal(await action.evaluate(el => getComputedStyle(el).cursor), "not-allowed");
    await action.evaluate(el => (el as HTMLButtonElement).click());
    gate.resolve(); f.flags.generateGate = undefined;
    await page.getByRole("button", { name: "重试生成", exact: true }).waitFor();
    assert.deepEqual(await geometry(), before, "failure feedback does not move the button");
    assert.equal(f.flags.generatePosts, 1, "disabled buttons cannot submit again");
    await page.screenshot({ path: ".artifacts/report-overview/retry-desktop.png" });
    f.setSourceFailure(false);
    await action.click();
    await page.locator(".task-report-overview-list a").waitFor();
    assert.deepEqual(await geometry(), before, "success does not resize the report controls");
    assert.equal(f.flags.generatePosts, 2);
    assert.match(await page.locator(".task-report-overview-list a").innerText(), /前往签发/);
    await page.screenshot({ path: ".artifacts/report-overview/generated-desktop.png" });
    await f.update(f.task.id, { requirement: { source: "text", summary: "报告生成后更新的需求" } });
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await page.locator(".task-report-overview-list").getByText("需复核", { exact: true }).waitFor();
    await action.click();
    await page.locator(".task-report-overview-list").getByText("前往签发", { exact: true }).waitFor();
    assert.equal(f.flags.generatePosts, 3, "outdated reports can be explicitly regenerated from the overview");
    assert.deepEqual(f.errors, []);
  } finally { await f.cleanup(); }
});

test("standalone report persists assessment, handles lost responses, signs inline, and revokes approval on edits", { skip: !executablePath }, async () => {
  const f = await fixture();
  const { page } = f;
  try {
    await f.advance(f.task.id); const report = await f.generate(f.task.id);
    await page.goto(`${f.base}/api/v1/test-reports/${report.id}/page`);
    await page.locator("#sign-test-report:enabled").waitFor();
    await mkdir(".artifacts/report-page", { recursive: true });
    await page.screenshot({ path: ".artifacts/report-page/standalone-desktop.png" });
    await page.locator('[data-review-bug="1001"]').click();
    await page.locator('textarea[name="reason"]').fill("非主链路，下一版本优化");
    f.flags.loseReview = true;
    await page.locator("[data-review-form]").evaluate(form => { (form as HTMLFormElement).requestSubmit(); (form as HTMLFormElement).requestSubmit(); });
    await page.locator(".rd-review-dialog").waitFor({ state: "hidden" });
    assert.equal(f.flags.reviewPosts, 1);
    assert.match(await page.locator('[data-assessment="1001"]').innerText(), /评估不解.*非主链路/s);
    await page.reload();
    await page.locator("#sign-test-report:enabled").waitFor();
    assert.match(await page.locator('[data-assessment="1001"]').innerText(), /root/);
    await page.locator("#sign-test-report").click();
    f.flags.loseSign = true;
    await page.locator("[data-sign-form]").evaluate(form => { (form as HTMLFormElement).requestSubmit(); (form as HTMLFormElement).requestSubmit(); });
    assert.equal(f.flags.signPosts, 0); // submitting the form cannot bypass the hold
    await holdReportSignature(page);
    await page.locator("#report-conclusion .rd-seal").waitFor();
    assert.equal(f.flags.signPosts, 1);
    assert.equal((await f.read(f.task.id)).releaseState, "pending-release");
    assert.equal(await page.locator(".rd-sign-dialog").isVisible(), true);
    await finishReportSignature(page);
    await page.locator("[data-report-approval]").scrollIntoViewIfNeeded();
    await page.screenshot({ path: ".artifacts/report-page/standalone-signed.png" });
    await page.locator('[data-review-bug="1001"]').click();
    await page.locator('textarea[name="reason"]').fill("调整风险说明");
    await page.getByRole("button", { name: "保存评估", exact: true }).click();
    assert.equal(f.flags.reviewPosts, 1); // required explicit invalidation confirmation
    await page.locator('input[name="invalidateSignature"]').check();
    await page.getByRole("button", { name: "保存评估", exact: true }).click();
    await page.locator(".rd-review-dialog").waitFor({ state: "hidden" });
    assert.equal((await f.read(f.task.id)).targetProgress!["home-android"]!.releaseState, "pending-signature");
    await page.setViewportSize({ width: 390, height: 844 });
    await page.locator('[data-review-bug="1001"]').click();
    await page.screenshot({ path: ".artifacts/report-page/standalone-mobile-review.png" });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await page.getByRole("button", { name: "关闭评估", exact: true }).click();
    await page.locator("#sign-test-report").click();
    await holdReportSignature(page);
    await page.locator(".rd-seal").waitFor();
    await finishReportSignature(page);
    await page.screenshot({ path: ".artifacts/report-page/standalone-mobile-signed.png" });
    await f.advance(f.task.id);
    await page.reload(); await page.locator('[data-review-bug="1001"]').click();
    await page.waitForFunction(() => (document.querySelector('[data-review-form] button[type="submit"]') as HTMLButtonElement)?.disabled);
    assert.match(await page.locator("[data-review-error]").innerText(), /已上线/);
    assert.deepEqual(f.errors, []);
  } finally { await f.cleanup(); }
});

test("old snapshots, read failures and concurrent evaluations cannot be signed or overwrite current decisions", { skip: !executablePath }, async () => {
  const f = await fixture();
  const { page, flags } = f;
  try {
    await f.advance(f.task.id); const report = await f.generate(f.task.id);
    const link = `${f.base}/api/v1/test-reports/${report.id}/page`;
    await page.goto(link); await page.locator("#sign-test-report:enabled").waitFor();
    await page.locator('[data-review-bug="1001"]').click();
    await page.locator('textarea[name="reason"]').fill("当前窗口未保存的评估");
    await f.json(`/api/v1/test-reports/${report.id}/bugs/1001/review`, "PUT", { decision: "not-fixing", reason: "另一个窗口已保存", expectedRevision: 0 });
    await page.getByRole("button", { name: "保存评估", exact: true }).click();
    await page.getByRole("button", { name: "保存评估", exact: true }).isDisabled();
    await page.waitForFunction(() => document.querySelector("[data-review-error]")?.textContent?.includes("变化") || document.querySelector("[data-review-error]")?.textContent?.includes("更新"));
    assert.equal(await page.locator('textarea[name="reason"]').inputValue(), "当前窗口未保存的评估");
    page.once("dialog", dialog => dialog.accept());
    await page.getByRole("button", { name: "关闭评估", exact: true }).click();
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
    await page.locator('[data-review-bug="1001"]').click();
    assert.equal(await page.getByRole("button", { name: "保存评估", exact: true }).isDisabled(), true);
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
    await f.json(`/api/v1/test-reports/${report.id}/bugs/1001/review`, "PUT", { decision: "not-fixing", reason: "另一窗口完成评估", expectedRevision: 0 });
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await page.waitForFunction(() => document.querySelector("[data-sign-error]")?.textContent?.includes("评估已变化"));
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
    await taskPage.locator("#task-report-entry:enabled").click();
    for (const checkbox of await taskPage.locator(".task-report-scope-options input").all()) await checkbox.check();
    await taskPage.locator("#generate-scoped-report").click();
    await taskPage.locator(".task-report-overview-list").getByText("前往签发", { exact: true }).waitFor();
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
