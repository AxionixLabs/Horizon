import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import test from "node:test";
import { chromium } from "playwright-core";
import { createRelayApplication } from "../../src/application.js";
import { createRelayHttpServer } from "../helpers/authenticated-server.js";
import { createReleaseTestingModule } from "../../src/release-testing/module.js";
import { InMemoryReleaseTestingRepository } from "../../src/release-testing/repository.js";
import { ReleaseTestingService } from "../../src/release-testing/service.js";
import { createTestReportsModule } from "../../src/test-reports/module.js";
import { TestReportService } from "../../src/test-reports/service.js";
import { InMemoryTestReportRepository } from "../../src/test-reports/repository.js";
import { listenForBrowser } from "../helpers/browser-server.js";
import { fulfillAuthenticatedFrontend } from "../helpers/frontend-route.js";
import { seedReleaseTargets } from "../helpers/release-testing-fixture.js";

const executablePath = [chromium.executablePath(), "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "C:/Program Files/Google/Chrome/Application/chrome.exe", "/usr/bin/chromium", "/usr/bin/google-chrome"].find(existsSync);

test("internal testing → pending dual-sign report; failures preserve progress", { skip: !executablePath }, async () => {
  const repository = new InMemoryReleaseTestingRepository();
  await seedReleaseTargets(repository);
  const tasks = new ReleaseTestingService(repository);
  const project = await tasks.createProject({ name: "Neewer Home", owner: "测试人员", apps: ["Neewer Home"] });
  const task = await tasks.createCandidate({ projectId: project.id, title: "上线前测试报告流程验收", owner: "测试人员" });
  await tasks.updateCandidate(task.id, { progress: "install-running", progressStatus: "completed" });
  let failSource = true, sourceReads = 0;
  const reports = new InMemoryTestReportRepository();
  const application = createRelayApplication([
    createReleaseTestingModule(repository),
    createTestReportsModule({ releaseRepository: repository, repository: reports, zentao: {
      baseUrl: "https://zentao.test/", async bugs() { sourceReads++; if (failSource) throw new Error("private upstream failure"); return []; },
    } }),
  ]);
  await application.initialize();
  const server = createRelayHttpServer({ releaseId: "report-flow-test", access: { trustedWebhookIps: [] }, notificationQueue: { driver: "inline" } }, application);
  const base = await listenForBrowser(server);
  const browser = await chromium.launch({ executablePath, headless: true });
  try {
    const context = await browser.newContext({ viewport: { width: 1366, height: 900 }, locale: "zh-CN", reducedMotion: "reduce" });
    const page = await context.newPage();
    const errors: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    await context.route("**/*", async route => { if (!await fulfillAuthenticatedFrontend(route)) await route.continue(); });
    await page.goto(`${base}/management#tasks`, { waitUntil: "networkidle" });
    await page.locator("[data-task-open]").first().click();
    assert.equal(await page.locator("#generate-test-report").count(), 0);
    assert.equal(await page.locator("#advance-stage").innerText(), "推进到发布流程");
    await page.locator("#advance-stage").click();
    await page.locator("#generate-test-report:enabled").waitFor();
    assert.equal((await repository.findCandidate(task.id))?.currentProgress, "release-flow");
    assert.equal((await repository.findCandidate(task.id))?.releaseState, "pending-signature");
    assert.equal(await page.locator("#advance-stage").innerText(), "等待双签");
    assert.equal(await page.locator("#task-progress-status-select > button").isDisabled(), true);
    await mkdir(".artifacts/report-flow", { recursive: true });
    await page.screenshot({ path: ".artifacts/report-flow/test-passed-desktop.png" });

    await page.locator("#generate-test-report").click();
    await page.getByRole("alert").filter({ hasText: "禅道未解决 BUG 查询失败" }).waitFor();
    assert.equal((await repository.findCandidate(task.id))?.currentProgress, "release-flow");
    assert.equal(await reports.findLatestReport(task.id), undefined);

    await page.setViewportSize({ width: 390, height: 844 });
    await page.locator("#generate-test-report").scrollIntoViewIfNeeded();
    await page.screenshot({ path: ".artifacts/report-flow/test-passed-mobile.png" });
    assert.equal(await page.locator(".evidence-dialog").evaluate(node => node.scrollWidth <= node.clientWidth + 1), true);
    failSource = false;
    await page.locator("#generate-test-report").click();
    await page.locator(".detail-report").waitFor();
    const report = await reports.findLatestReport(task.id);
    assert.ok(report);
    assert.equal(new URL(page.url()).hash, "#tasks");
    assert.equal((await repository.findCandidate(task.id))?.currentProgress, "release-flow");
    assert.equal(report.model.conclusion.status, "allowed-with-changes");
    assert.equal(sourceReads, 3);
    assert.equal(await page.locator("#report-admin-token").count(), 0);
    const md = await fetch(`${base}/api/v1/test-reports/${report.id}/download?format=md`).then(response => response.text());
    assert.match(md, /尚未纳入/);

    const reportService = new TestReportService(reports, repository, {
      baseUrl: "https://zentao.test/", async bugs() { return []; },
    });
    await reportService.sign(report.id, { id: "admin", username: "admin", displayName: "管理员", roles: ["admin"] });
    await reportService.sign(report.id, { id: "root", username: "root", displayName: "超管", roles: ["super_admin"] });
    assert.equal((await repository.findCandidate(task.id))?.releaseState, "pending-release");
    await page.locator("#close-evidence").click();
    await page.reload({ waitUntil: "networkidle" });
    await page.locator("[data-task-open]").first().click();
    await page.getByRole("button", { name: "查看报告", exact: true }).waitFor();
    assert.equal(sourceReads, 3);
    await Promise.all([
      page.waitForResponse(response => response.url().endsWith(`/tasks/${task.id}/advance`) && response.status() === 200),
      page.locator("#advance-stage").click(),
    ]);
    assert.equal((await repository.findCandidate(task.id))?.currentProgress, "release-flow");
    assert.equal((await repository.findCandidate(task.id))?.releaseState, "launched");
    assert.deepEqual(errors, []);
    await context.close();
  } finally {
    await browser.close();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await application.dispose();
  }
});
