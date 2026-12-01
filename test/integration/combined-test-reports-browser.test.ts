import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import test from "node:test";
import { chromium } from "playwright-core";
import { ReleaseTestingService } from "../../src/release-testing/service.js";
import { prepareTaskStage } from "../helpers/release-testing-fixture.js";
import { flowActor, releaseFlowHttp } from "../helpers/release-flow-http.js";
import { fulfillFrontend } from "../helpers/frontend-route.js";
import type { TestReport } from "../../src/test-reports/types.js";
import { finishReportSignature, holdReportSignature } from "../helpers/report-signing-browser.js";

const executablePath = [chromium.executablePath(), "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "C:/Program Files/Google/Chrome/Application/chrome.exe", "/usr/bin/chromium"].find(existsSync);

test("the coordinator selects cross-owner requirements, recovers generation and submits one shared report without extra confirmations", { skip: !executablePath }, async () => {
  const peer = { ...flowActor("member"), id: "peer", username: "peer", displayName: "主责乙", personnelUserId: "peer-user" };
  const f = await releaseFlowHttp([], { peer }), browser = await chromium.launch({ executablePath, headless: true });
  try {
    const service = new ReleaseTestingService(f.repository);
    const a = await f.create(["home-android", "home-ios"], "设备连接稳定性优化"), b = await f.create(["home-android", "home-ios"], "设置页交互与异常恢复"), occupied = await f.create(["home-android"], "已有签发申请的需求");
    for (const task of [a, b, occupied]) await prepareTaskStage(service, task.id, { progress: "release-flow" });
    await f.repository.savePersonnel([...(await f.repository.listPersonnel()), { id: "peer-person", name: "主责乙", userId: "peer-user", enabled: true, createdAt: b.createdAt, updatedAt: b.updatedAt }]);
    await f.update(b.id, { assignees: { ownerId: "peer-person", supportIds: [], relatedIds: [] } });
    const partial = await f.read(b.id); partial.targetProgress!["home-ios"]!.currentProgress = "install-running";
    partial.targetProgress!["home-ios"]!.releaseState = undefined; await f.repository.saveCandidate(partial);
    for (const task of [a, b]) await f.update(task.id, { requirement: { source: "text", summary: `${task.title}：验证正常操作和异常恢复。` }, submissions: { "home-android": { version: "1.8.0" } } });
    const previous = await f.generate(occupied.id); await f.submit(previous.id);
    const context = await browser.newContext({ viewport: { width: 1440, height: 1050 }, reducedMotion: "reduce" });
    let writes = 0, generated: TestReport | undefined, failWorkspaceRead = false;
    const errors: string[] = [];
    await context.route("**/*", async route => {
      const path = new URL(route.request().url()).pathname;
      if (path === "/api/v1/test-reports/workspace/data" && failWorkspaceRead) return route.abort("failed");
      if (path === "/api/v1/auth/me") { const user = flowActor(); return route.fulfill({ json: { user, permissions: user.permissions, groups: [] } }); }
      if (path === "/api/v1/test-reports" && route.request().method() === "POST") {
        writes++; const response = await route.fetch(); generated = await response.json() as TestReport;
        return route.abort("failed");
      }
      if (!await fulfillFrontend(route)) await route.continue();
    });
    const page = await context.newPage(); page.setDefaultTimeout(15000); page.on("pageerror", error => errors.push(error.message));
    await page.goto(`${f.base}/api/v1/test-reports/workspace?candidateId=${a.id}`, { waitUntil: "networkidle" });
    await page.getByRole("textbox", { name: "1 发布版本" }).fill("1.3.0");
    assert.equal(await page.locator(".rw-related-table tbody tr").count(), 3);
    const optionKeys = await page.locator('input[name="requirement"]').evaluateAll(inputs => inputs.map(input => (input as HTMLInputElement).value));
    assert.equal(new Set(optionKeys).size, optionKeys.length, "no duplicate requirement-platform options");
    assert.equal(optionKeys.filter(key => key === a.id).length, 1);
    assert.equal(await page.locator('input[name="target"][value="android"]').count(), 1);
    const requirement = page.getByRole("checkbox", { name: b.title, exact: true });
    const android = page.getByRole("checkbox", { name: "Android", exact: true });
    const ios = page.getByRole("checkbox", { name: "iOS", exact: true });
    assert.equal(await ios.isDisabled(), false);
    await ios.uncheck();
    assert.equal(await page.getByRole("checkbox", { name: occupied.title, exact: true }).isDisabled(), true);
    await page.getByRole("button", { name: "全选可用需求" }).click(); assert.equal(await requirement.isChecked(), true);
    assert.equal(await ios.isDisabled(), true);
    assert.match(await page.locator("[data-release-platform-status]").innerText(), /设置页交互与异常恢复.*内测未完成/);
    await page.getByRole("button", { name: "清空关联" }).click(); assert.equal(await requirement.isChecked(), false);
    assert.equal(await ios.isDisabled(), false);
    assert.equal(await ios.isChecked(), false, "manually excluded platforms stay excluded when requirements change");
    await requirement.check();
    assert.equal(await android.isChecked(), true);
    assert.equal(await ios.isDisabled(), true);
    const beforeArchive = await f.read(b.id);
    failWorkspaceRead = true;
    await page.evaluate(() => document.body.dispatchEvent(new Event("report-refresh")));
    await page.getByText("任务状态暂时无法读取，请刷新页面后重试。", { exact: true }).waitFor();
    assert.equal(await requirement.isChecked(), true);
    assert.equal(await page.getByRole("button", { name: "生成测试报告", exact: true }).isDisabled(), true);
    await f.repository.saveCandidate({ ...beforeArchive, archivedAt: new Date().toISOString() });
    failWorkspaceRead = false;
    await page.evaluate(() => document.body.dispatchEvent(new Event("report-refresh")));
    await page.getByText("已移出项目、删除或归档，请移除该需求", { exact: false }).first().waitFor();
    assert.equal(await requirement.isChecked(), true, "a lost selected requirement stays visible");
    assert.equal(await page.getByRole("button", { name: "生成测试报告", exact: true }).isDisabled(), true);
    await requirement.uncheck();
    await f.repository.saveCandidate(beforeArchive);
    await page.evaluate(() => document.body.dispatchEvent(new Event("report-refresh")));
    await page.waitForFunction(() => !document.querySelector(".rw-related-table")?.textContent?.includes("已移出项目"));
    await requirement.check();
    assert.match(await page.locator("[data-workspace-selection]").innerText(), /2.*个需求/s);
    assert.doesNotMatch(await page.locator(".rw-related-table").innerText(), /需主责确认/);
    assert.match(await page.locator(".rw-related-table").innerText(), /主责乙/);
    await mkdir(".artifacts/combined-reports", { recursive: true });
    await page.screenshot({ path: ".artifacts/combined-reports/select-desktop.png", fullPage: true });
    await page.setViewportSize({ width: 390, height: 844 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
    await page.screenshot({ path: ".artifacts/combined-reports/select-mobile.png", fullPage: true });
    await page.getByRole("button", { name: "暗色模式", exact: true }).click();
    await page.screenshot({ path: ".artifacts/combined-reports/select-mobile-dark.png", fullPage: true });
    await page.getByRole("button", { name: "亮色模式", exact: true }).click();
    await page.setViewportSize({ width: 1440, height: 1050 });
    await page.getByRole("button", { name: "生成测试报告", exact: true }).click();
    await page.waitForURL(url => url.searchParams.has("report"));
    assert.equal(writes, 1, "lost generation responses are reconciled without repeating the POST");
    assert.equal(generated?.scopes?.length, 2);
    assert.equal(generated?.model.release?.version, "1.3.0");
    assert.deepEqual(generated?.model.release?.platforms, ["android"]);
    const id = generated!.id;
    assert.equal(await page.locator(".rd-requirement-scope tbody tr").count(), 2);
    await page.locator("[data-report-submit]:enabled").waitFor();
    assert.equal(await page.locator("[data-report-confirm], .rd-owner-confirmations").count(), 0);
    assert.match(await page.locator(".rd-requirement-scope").innerText(), /主责乙/);
    const peerContext = await browser.newContext({ viewport: { width: 1440, height: 1050 }, extraHTTPHeaders: { "x-test-actor": "peer" } });
    await peerContext.route("**/*", async route => { if (!await fulfillFrontend(route)) await route.continue(); });
    const peerPage = await peerContext.newPage(); peerPage.setDefaultTimeout(15000);
    await peerPage.goto(`${f.base}/api/v1/test-reports/workspace?candidateId=${b.id}&report=${id}`, { waitUntil: "networkidle" });
    assert.equal(await peerPage.locator("[data-report-edit]").count(), 0);
    assert.equal(await peerPage.locator("[data-report-submit], [data-report-confirm]").count(), 0);
    assert.match(await peerPage.locator(".rd-requirement-scope").innerText(), /主责乙/);
    await page.getByRole("button", { name: "申请签发", exact: true }).click();
    await page.waitForFunction(() => document.querySelector("[data-report-state]")?.getAttribute("data-report-state") === "pending-signature");
    await page.screenshot({ path: ".artifacts/combined-reports/report-desktop.png", fullPage: true });
    await page.setViewportSize({ width: 390, height: 844 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
    await page.screenshot({ path: ".artifacts/combined-reports/report-mobile.png", fullPage: true });
    await f.sign(id, "admin");
    await page.setViewportSize({ width: 1440, height: 1050 });
    await page.goto(`${f.base}/management#tasks`, { waitUntil: "networkidle" });
    for (const task of [a, b]) {
      await page.waitForFunction(taskId => document.querySelector(`[data-task-id="${taskId}"] .task-report-indicator`)?.getAttribute("data-state") === "signed", task.id);
      assert.equal(await page.locator(`[data-task-id="${task.id}"] .task-report-indicator a`).first().getAttribute("href"), `/api/v1/test-reports/${id}/page`);
    }
    assert.deepEqual(errors, []);
    await peerContext.close(); await context.close();
  } finally { await browser.close(); await f.close(); }
});

test("a member coordinates a three-requirement release through withdrawal, return, revision, signing and platform release", { skip: !executablePath }, async () => {
  const owner = { ...flowActor("member"), id: "owner", username: "owner", displayName: "主责甲", personnelUserId: "owner-user" };
  const peer = { ...flowActor("member"), id: "peer", username: "peer", displayName: "主责乙", personnelUserId: "peer-user" };
  const f = await releaseFlowHttp([], { owner, peer }), browser = await chromium.launch({ executablePath, headless: true });
  const output = ".artifacts/report-flow-audit";
  try {
    await mkdir(output, { recursive: true });
    const service = new ReleaseTestingService(f.repository);
    const a = await f.create(["home-android", "home-ios", "home-server"], "设备连接稳定性优化");
    const b = await f.create(["home-android", "home-ios"], "场景收藏与快捷调用");
    const c = await f.create(["home-android"], "Android 蓝牙权限引导");
    const tasks = [a, b, c];
    await f.repository.savePersonnel([
      { id: "owner-person", name: "主责甲", userId: "owner-user", enabled: true, createdAt: a.createdAt, updatedAt: a.updatedAt },
      { id: "peer-person", name: "主责乙", userId: "peer-user", enabled: true, createdAt: b.createdAt, updatedAt: b.updatedAt },
    ]);
    for (const task of tasks) {
      await f.update(task.id, {
        assignees: { ownerId: task.id === b.id ? "peer-person" : "owner-person", supportIds: [], relatedIds: [] },
        requirement: { source: "text", summary: `${task.title}：完成正常操作与异常恢复验证。` },
        submissions: Object.fromEntries(task.linkedTargets.map(id => [id, { version: "1.3.0" }])),
      });
      await prepareTaskStage(service, task.id, { progress: "release-flow" });
    }
    const errors: string[] = [];
    const open = async (actor: "owner" | "peer" | "admin") => {
      const context = await browser.newContext({ viewport: { width: 1440, height: 1050 }, reducedMotion: "reduce", extraHTTPHeaders: { "x-test-actor": actor } });
      await context.route("**/*", async route => {
        if (new URL(route.request().url()).pathname === "/api/v1/auth/me") {
          const user = actor === "owner" ? owner : actor === "peer" ? peer : flowActor("admin");
          return route.fulfill({ json: { user, permissions: user.permissions, groups: [] } });
        }
        if (!await fulfillFrontend(route)) await route.continue();
      });
      const page = await context.newPage(); page.setDefaultTimeout(15000);
      page.on("pageerror", error => errors.push(error.message));
      return page;
    };
    const page = await open("owner"), admin = await open("admin"), peerPage = await open("peer");
    const workspaceUrl = (id?: string) => `${f.base}/api/v1/test-reports/workspace?candidateId=${a.id}${id ? `&report=${id}` : ""}`;
    const checkSelection = async () => {
      await page.locator("[data-report-submit]:enabled").waitFor();
      assert.equal(await page.getByRole("textbox", { name: "1 发布版本" }).inputValue(), "1.3.0");
      const ids = await page.locator('input[name="requirement"]:checked').evaluateAll(inputs => inputs.map(input => (input as HTMLInputElement).value).sort());
      assert.deepEqual(ids, tasks.map(task => task.id).sort(), "reopening keeps all three requirements selected");
      const platforms = await page.locator('input[name="target"]:checked').evaluateAll(inputs => inputs.map(input => (input as HTMLInputElement).value).sort());
      assert.deepEqual(platforms, ["android", "ios"], "reopening never adds the excluded server platform");
      assert.equal(await page.locator(".rd-requirement-scope tbody tr").count(), 5);
      assert.doesNotMatch(await page.locator(".rw-controls, .rd-signoff").allTextContents().then(parts => parts.join(" ")), /需主责确认|待.*主责确认/);
    };
    const checkProgress = async (state: string, reportId?: string) => {
      for (const task of tasks) {
        const stored = await f.read(task.id);
        for (const targetId of task.linkedTargets.filter(id => id !== "home-server")) {
          assert.equal(stored.targetProgress?.[targetId]?.releaseState, state);
          assert.equal(stored.targetProgress?.[targetId]?.releaseReportId, reportId);
        }
      }
      assert.equal((await f.read(a.id)).targetProgress?.["home-server"]?.releaseState, "report-preparation", "unselected platform is unchanged");
    };
    await page.goto(workspaceUrl(), { waitUntil: "networkidle" });
    await page.getByRole("textbox", { name: "1 发布版本" }).fill("1.3.0");
    await page.getByRole("checkbox", { name: b.title, exact: true }).check();
    await page.getByRole("checkbox", { name: c.title, exact: true }).check();
    await page.locator('input[name="target"][value="server"]').uncheck();
    await page.screenshot({ path: `${output}/01-selection.png`, fullPage: true });
    await page.getByRole("button", { name: "生成测试报告", exact: true }).click();
    await page.waitForURL(url => url.searchParams.has("report"));
    const firstId = new URL(page.url()).searchParams.get("report")!;
    await checkSelection();
    await page.reload({ waitUntil: "networkidle" }); await checkSelection();
    const beforeArchive = await f.read(b.id);
    await f.repository.saveCandidate({ ...beforeArchive, archivedAt: new Date().toISOString() });
    await page.reload({ waitUntil: "networkidle" });
    await page.getByText("已移出项目、删除或归档，请移除该需求", { exact: false }).first().waitFor();
    assert.equal(await page.getByRole("checkbox", { name: b.title, exact: true }).isChecked(), true);
    assert.equal(await page.getByRole("button", { name: "生成测试报告", exact: true }).isDisabled(), true);
    await f.repository.saveCandidate(beforeArchive);
    await page.reload({ waitUntil: "networkidle" }); await checkSelection();
    await page.locator("[data-report-edit]").click();
    await page.locator('[name="conclusion"]').fill("1.3.0 三项需求内测通过，建议按所选平台发布。");
    await page.locator('[name="regressionScopeText"]').fill("账号登录、设备连接、场景数据恢复与升级兼容。");
    await page.getByRole("button", { name: "保存修改", exact: true }).click();
    await page.locator(".rd-edit-dock").waitFor({ state: "hidden" });
    await page.locator("[data-report-submit]:enabled").waitFor();
    await peerPage.goto(`${f.base}/api/v1/test-reports/workspace?candidateId=${b.id}&report=${firstId}`, { waitUntil: "networkidle" });
    assert.equal(await peerPage.locator("[data-report-edit], [data-report-submit], [data-report-confirm]").count(), 0);
    assert.match(await peerPage.locator(".rd-requirement-scope").innerText(), /主责甲[\s\S]*主责乙/);
    await f.submit(firstId, "peer", 403); await f.sign(firstId, "owner", 403);
    await page.locator("[data-report-submit]").click();
    await page.locator("[data-report-withdraw]:enabled").waitFor(); await checkProgress("pending-signature", firstId);
    await page.waitForFunction(() => [...document.querySelectorAll(".rw-target-copy")].filter(node => node.textContent?.includes("待签发")).length === 2);
    assert.equal(await page.locator("[data-release-platform-status]").innerText(), "");
    await page.locator("[data-report-withdraw]").click();
    await page.locator("[data-report-submit]:enabled").waitFor(); await checkProgress("report-preparation");
    await checkSelection();
    await page.locator("[data-report-submit]").click();
    await page.locator("[data-report-withdraw]:enabled").waitFor();
    await admin.goto(workspaceUrl(firstId), { waitUntil: "networkidle" });
    assert.equal(await admin.locator("[data-report-edit], [data-report-submit]").count(), 0);
    await admin.locator("[data-report-return]:enabled").click();
    await admin.locator('[name="returnReason"]').fill("补充升级后场景恢复的验证结论。");
    await admin.getByRole("button", { name: "确认打回", exact: true }).click();
    await admin.locator(".rd-return-dialog").waitFor({ state: "hidden" });
    await checkProgress("report-preparation");
    await page.reload({ waitUntil: "networkidle" });
    await page.locator(".rd-signoff").screenshot({ path: `${output}/02-returned.png` });
    await page.locator("[data-report-revise]:enabled").click();
    await page.waitForURL(url => url.searchParams.get("report") !== firstId);
    const revisedId = new URL(page.url()).searchParams.get("report")!;
    await checkSelection();
    const revised = await f.json<TestReport>(`/api/v1/test-reports/${revisedId}`);
    assert.equal(revised.version, 2); assert.equal(revised.model.release?.version, "1.3.0");
    assert.match(revised.model.conclusion.reviewText, /三项需求内测通过/);
    assert.equal(revised.model.regressionScopeText, "账号登录、设备连接、场景数据恢复与升级兼容。");
    await page.locator("[data-report-edit]").click();
    await page.locator('[name="conclusion"]').fill("三项需求内测通过；已补充升级后场景恢复验证，可以发布。");
    await page.getByRole("button", { name: "保存修改", exact: true }).click();
    await page.locator(".rd-edit-dock").waitFor({ state: "hidden" });
    await page.locator("[data-report-submit]:enabled").click();
    await page.locator("[data-report-withdraw]:enabled").waitFor(); await checkProgress("pending-signature", revisedId);
    await admin.goto(workspaceUrl(revisedId), { waitUntil: "networkidle" });
    await admin.locator("#sign-test-report:enabled").click();
    await holdReportSignature(admin); await finishReportSignature(admin);
    await checkProgress("pending-release", revisedId);
    const signed = await f.json<TestReport>(`/api/v1/test-reports/${revisedId}`);
    assert.equal(signed.signatures?.length, 1); assert.equal(signed.signatures?.[0]?.userId, "admin");
    assert.equal(signed.approvalState, "signed"); assert.equal(signed.model.platformResults.length, 5);
    assert.deepEqual(signed.workflowHistory?.map(entry => entry.action), ["submitted", "signed"]);
    for (const task of tasks) assert.equal((await f.json<TestReport>(`/api/v1/test-reports?candidateId=${task.id}`)).id, revisedId);
    for (const width of [1440, 390, 320]) {
      await admin.setViewportSize({ width, height: 1000 });
      assert.equal(await admin.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
      await admin.locator(".rd-signoff").screenshot({ path: `${output}/03-signed-${width}.png` });
    }
    for (const task of tasks) for (const targetId of task.linkedTargets.filter(id => id !== "home-server")) await f.advance(task.id, 200, "admin", targetId);
    await checkProgress("launched", revisedId);
    assert.equal((await f.json<TestReport>(`/api/v1/test-reports/${revisedId}`)).invalidReason, undefined);
    assert.equal((await f.json<TestReport>(`/api/v1/test-reports/${firstId}`)).approvalState, "returned");
    assert.deepEqual(errors, []);
  } finally { await browser.close(); await f.close(); }
});
