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
async function fixture() {
  const f = await releaseFlowHttp([{ id: 1001, product: 18, title: "弱网恢复后灯效显示延迟", priority: 2, severity: 2, status: "active", resolution: "", owner: "开发一", openedAt: Date.now() }]);
  const task = await f.create(undefined, "Home V2.6.0 · 设备连接与灯效回归");
  await f.update(task.id, { requirement: { source: "text", summary: "验证设备连接、场景切换与弱网恢复，覆盖 Android、iOS 和 Server" } });
  await prepareTaskStage(new ReleaseTestingService(f.repository), task.id, { progress: "install-running", progressStatus: "completed" });
  const browser = await chromium.launch({ executablePath, headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, reducedMotion: "reduce" });
  const page = await context.newPage(); page.setDefaultTimeout(12000);
  const flags = { actor: "root", loseGenerate: false, loseSign: false, failSign: false, failRead: false, signPosts: 0, generatePosts: 0, reviewPosts: 0, loseReview: false };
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
      const signing = path.endsWith("/sign");
      if (signing) flags.signPosts++; else flags.generatePosts++;
      if (signing && flags.failSign) { flags.failSign = false; return route.fulfill({ status: 503, json: { error: "签发结果暂不可用" } }); }
      if (signing ? flags.loseSign : flags.loseGenerate) {
        if (signing) flags.loseSign = false; else flags.loseGenerate = false;
        const response = await route.fetch(); assert.ok(response.ok()); return route.abort("failed");
      }
    }
    if (!await fulfillFrontend(route)) await route.continue();
  });
  const openTask = async () => { await page.goto(`${f.base}/management#tasks`, { waitUntil: "networkidle" }); if (!await page.locator("#evidence-modal").isVisible()) await page.locator('[data-platform-focus="home-android"]').click(); };
  return { ...f, task, browser, context, page, flags, errors, openTask, async cleanup() { await browser.close(); await f.close(); } };
}

test("task opens a complete HTML report in a new tab; drafts and attachment selections stay in the task", { skip: !executablePath }, async () => {
  const f = await fixture();
  try {
    await f.openTask();
    f.setSourceFailure(true);
    await f.page.locator("#advance-stage").click();
    await f.page.locator("#task-report-entry:enabled").click();
    await f.page.waitForFunction(() => document.querySelector("#task-report-entry")?.textContent?.includes("重试生成"));
    assert.equal((await f.read(f.task.id)).targetProgress!["home-android"]!.releaseState, "pending-signature");
    f.setSourceFailure(false); f.flags.loseGenerate = true;
    await f.page.locator("#task-report-entry").click();
    await f.page.locator("a#task-report-entry").waitFor();
    await f.page.locator('[data-detail-tab="requirement"]').click();
    await f.page.locator("#requirement-summary").fill("保留当前尚未保存的需求草稿");
    await f.page.locator('#evidence-modal input[type="file"]').last().setInputFiles({ name: "draft.txt", mimeType: "text/plain", buffer: Buffer.from("attachment draft") });
    const [reportPage] = await Promise.all([f.context.waitForEvent("page"), f.page.locator("#task-report-entry").click()]);
    await reportPage.waitForLoadState("networkidle");
    assert.match(reportPage.url(), /\/api\/v1\/test-reports\/[^/]+\/page$/);
    assert.equal(await reportPage.locator("#app-shell, #evidence-modal, iframe").count(), 0);
    await reportPage.locator("#report-conclusion #sign-test-report:enabled").waitFor();
    assert.equal(await f.page.locator("#requirement-summary").inputValue(), "保留当前尚未保存的需求草稿");
    assert.equal(await f.page.locator('#evidence-modal input[type="file"]').last().evaluate(node => (node as HTMLInputElement).files?.length), 1);
    assert.equal(await f.page.locator("#evidence-modal").isVisible(), true);
    await reportPage.close();
    assert.equal(await f.page.locator('[data-detail-tab="requirement"]').getAttribute("aria-selected"), "true");
    assert.deepEqual(f.errors, []);
  } finally { await f.cleanup(); }
});

test("pending signature offers a stable, permission-aware report action and aligns the report status text", { skip: !executablePath }, async () => {
  const f = await fixture(), { page } = f;
  try {
    await f.advance(f.task.id);
    await f.openTask();
    const action = page.locator("#advance-stage");
    await page.getByRole("button", { name: "生成报告", exact: true }).waitFor();
    assert.equal(f.flags.generatePosts, 0, "opening a reminder never generates a report");
    await page.locator('[data-detail-tab="requirement"]').click();
    await page.locator("#requirement-summary").fill("尚未保存的需求");
    assert.equal(await action.isDisabled(), true, "generation cannot omit unsaved drafts");
    await page.reload();
    await f.openTask();
    f.flags.failRead = true;
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await page.getByRole("button", { name: "重新读取报告", exact: true }).waitFor();
    f.flags.failRead = false;
    await action.click();
    await page.getByRole("button", { name: "生成报告", exact: true }).waitFor();
    assert.equal(await action.isEnabled(), true);
    assert.equal(f.flags.generatePosts, 0, "read errors offer a read retry, never regeneration");
    await mkdir(".artifacts/report-reminder", { recursive: true });
    for (const width of [1440, 390, 320]) {
      await page.setViewportSize({ width, height: 1000 });
      for (const theme of ["blueprint", "paper", "ocean", "amber"]) {
        await page.evaluate(value => { document.documentElement.dataset.theme = value; }, theme);
        assert.equal(await action.evaluate(el => el.scrollWidth > el.clientWidth + 1), false, `${theme}/${width}: reminder fits`);
        assert.equal(await page.locator(".detail-footer").evaluate(el => el.scrollWidth > el.clientWidth + 1), false);
      }
      const before = await action.boundingBox();
      await page.emulateMedia({ reducedMotion: "no-preference" });
      await page.waitForFunction(() => getComputedStyle(document.querySelector("#advance-stage")!, "::after").animationName === "report-action-marker");
      const motion = await action.evaluate(el => ({ button: getComputedStyle(el).animationName, marker: getComputedStyle(el, "::after").animationName }));
      assert.deepEqual(motion, { button: "none", marker: "report-action-marker" });
      assert.deepEqual(await action.boundingBox(), before, "animation never moves the button");
      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.waitForFunction(() => getComputedStyle(document.querySelector("#advance-stage")!, "::after").animationName === "none");
      assert.equal(await action.evaluate(el => getComputedStyle(el, "::after").animationName), "none");
      await page.screenshot({ path: `.artifacts/report-reminder/generate-${width}.png` });
    }
    const bounds = await action.boundingBox();
    await action.click();
    await page.getByRole("link", { name: "前往签发", exact: true }).waitFor();
    assert.equal(f.flags.generatePosts, 1);
    assert.deepEqual(await action.boundingBox(), bounds, "generate-to-sign changes neither size nor position");
    const textBounds = await page.locator("#task-report-entry > span, #task-report-entry > small").evaluateAll(nodes => nodes.map(node => {
      const range = document.createRange(); range.selectNodeContents(node); const { y, height } = range.getBoundingClientRect(); return { y, height };
    }));
    assert.equal(textBounds.length, 2);
    assert.deepEqual(textBounds[0], textBounds[1], "report link and approval label share the same text baseline");
    assert.equal(await action.getAttribute("target"), "_blank");
    await page.screenshot({ path: ".artifacts/report-reminder/sign-320.png" });
    await f.update(f.task.id, { requirement: { source: "text", summary: "报告生成后更新的需求" } });
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await page.getByRole("button", { name: "重新生成报告", exact: true }).waitFor();
    await action.click();
    await page.getByRole("link", { name: "前往签发", exact: true }).waitFor();
    assert.equal(f.flags.generatePosts, 2, "outdated reports can be explicitly regenerated");
    f.flags.actor = "member"; await f.context.setExtraHTTPHeaders({ "x-test-actor": "member" });
    await page.reload();
    await f.openTask();
    await page.locator("a#advance-stage").waitFor();
    assert.equal(await action.innerText(), "查看报告");
    assert.equal(await action.evaluate(el => el.classList.contains("is-actionable")), false, "read-only viewers are not asked to sign");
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
