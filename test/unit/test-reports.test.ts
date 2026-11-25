import assert from "node:assert/strict";
import test from "node:test";
import { InMemoryReleaseTestingRepository } from "../../src/release-testing/repository.js";
import { ReleaseTestingService } from "../../src/release-testing/service.js";
import { createRelayApplication } from "../../src/application.js";
import { InMemoryTestReportRepository } from "../../src/test-reports/repository.js";
import { createNeewerHomeRuleSet } from "../../src/test-reports/rules.js";
import { TestReportService } from "../../src/test-reports/service.js";
import { supportsProgressStatus, type ReleaseCandidate } from "../../src/release-testing/types.js";
import { createConfiguredTestReportsModule, createTestReportsModule } from "../../src/test-reports/module.js";
import { renderTestReportMarkdown, renderTestReportPage } from "../../src/test-reports/page.js";
import { seedReleaseTargets } from "../helpers/release-testing-fixture.js";

async function reachReleaseFlow(service: ReleaseTestingService, candidateId: string): Promise<ReleaseCandidate> {
  for (let index = 0; index < 5; index += 1) {
    const current = (await service.board()).candidates.find(candidate => candidate.id === candidateId);
    assert(current);
    if (supportsProgressStatus(current.currentProgress)) await service.updateCandidate(candidateId, { progressStatus: "completed" });
    await service.advanceCandidate(candidateId, {});
  }
  const candidate = (await service.board()).candidates.find(value => value.id === candidateId);
  assert(candidate);
  return candidate;
}

test("Neewer Home report freezes requirement rules and unresolved ZenTao BUGs", async () => {
  const releaseRepository = new InMemoryReleaseTestingRepository();
  await seedReleaseTargets(releaseRepository);
  const releaseService = new ReleaseTestingService(releaseRepository);
  const project = await releaseService.createProject({ name: "Neewer Home", owner: "测试主责", targets: ["app-neewer-home-android", "app-neewer-home-ios"] });
  const candidate = await releaseService.createCandidate({ projectId: project.id, title: "Home 2.1.8 / 2.2.4 测试", owner: "测试主责", testSupports: ["支撑一"], developers: ["研发一"] });
  await reachReleaseFlow(releaseService, candidate.id);
  const reportRepository = new InMemoryTestReportRepository([createNeewerHomeRuleSet()]);
  const service = new TestReportService(reportRepository, releaseRepository, {
    baseUrl: "http://zentao.test/zentao/",
    async bugs(productId) {
      assert.equal(productId, 18);
      return [
        { id: 1001, product: 18, title: "登录页异常", priority: 1, severity: 1, status: "active", resolution: "", owner: "开发一", openedAt: Date.parse("2026-11-18T10:00:00+08:00") },
        { id: 1002, product: 18, title: "已解决问题", priority: 2, severity: 2, status: "resolved", resolution: "fixed", owner: "开发二", openedAt: Date.parse("2026-11-17T10:00:00+08:00") },
      ];
    },
  });

  const report = await service.generate(candidate.id);
  assert.equal(report.projectName, "Neewer Home");
  assert.equal(report.model.document.clientVersions.join(" / "), "Android V2.1.8 / iOS V2.2.4");
  assert.equal(report.model.versionContents.length, 3);
  assert.equal(report.model.regressionScope.length, 9);
  assert.equal(report.model.compatibilityTargets.length, 6);
  assert.deepEqual(report.model.bugs.map(item => item.id), [1001]);
  assert.equal(report.model.conclusion.status, "allowed-with-changes");
  assert.equal(report.fingerprint.length, 64);
  assert.match(report.model.dataQualityWarnings.join("\n"), /34/);
  const repeated = await service.generate(candidate.id);
  assert.equal(repeated.id, report.id);
  assert.equal(repeated.fingerprint, report.fingerprint);
});

test("report generation stops when ZenTao cannot provide unresolved BUGs", async () => {
  const releaseRepository = new InMemoryReleaseTestingRepository();
  await seedReleaseTargets(releaseRepository);
  const releaseService = new ReleaseTestingService(releaseRepository);
  const project = await releaseService.createProject({ name: "Neewer Home", owner: "测试主责", targets: ["app-neewer-home-android"] });
  const candidate = await releaseService.createCandidate({ projectId: project.id, title: "Home smoke", owner: "测试主责" });
  await reachReleaseFlow(releaseService, candidate.id);
  const service = new TestReportService(new InMemoryTestReportRepository(), releaseRepository, {
    baseUrl: "http://zentao.test/zentao/",
    async bugs() { throw new Error("timeout"); },
  });
  await assert.rejects(service.generate(candidate.id), /禅道未解决 BUG 查询失败/);
});

test("release-flow reports await dual signature and a source failure preserves the task and last report", async () => {
  const repository = new InMemoryReleaseTestingRepository();
  await seedReleaseTargets(repository);
  const tasks = new ReleaseTestingService(repository);
  const project = await tasks.createProject({ name: "Neewer Home", owner: "主责", targets: ["app-neewer-home-android", "app-neewer-home-ios"] });
  const candidate = await tasks.createCandidate({ projectId: project.id, title: "上线前报告", owner: "主责" });
  await reachReleaseFlow(tasks, candidate.id);
  const pendingSignature = await repository.findCandidate(candidate.id);
  let fail = false, reads = 0;
  const reports = new TestReportService(new InMemoryTestReportRepository(), repository, {
    baseUrl: "https://zentao.test/", async bugs() { reads++; if (fail) throw new Error("private source error"); return []; },
  });
  assert.equal(await reports.getLatestReport(candidate.id), undefined);
  const report = await reports.generate(candidate.id);
  assert.equal(report.model.conclusion.status, "allowed-with-changes");
  assert.deepEqual(report.model.conclusion.gateReasons, []);
  assert.deepEqual(report.model.platformResults.map(item => item.progress), ["install-running", "install-running"]);
  assert.deepEqual(report.model.platformResults.map(item => item.status), ["completed", "completed"]);
  assert.match(report.model.dataQualityWarnings.join("\n"), /尚未纳入/);
  assert.equal(report.approvalState, "pending-signature");
  assert.deepEqual(await repository.findCandidate(candidate.id), pendingSignature);
  assert.equal((await reports.getLatestReport(candidate.id))?.id, report.id);
  assert.equal(reads, 1);
  assert.equal((await reports.generate(candidate.id)).id, report.id);
  fail = true;
  await assert.rejects(reports.generate(candidate.id), /禅道未解决 BUG 查询失败/);
  assert.equal((await reports.getLatestReport(candidate.id))?.id, report.id);
  assert.deepEqual(await repository.findCandidate(candidate.id), pendingSignature);
  await assert.rejects(reports.getLatestReport("missing-task"), /was not found/);
});

test("dual signatures move the task to pending release and only the overview can mark it online", async () => {
  const repository = new InMemoryReleaseTestingRepository();
  await seedReleaseTargets(repository);
  const tasks = new ReleaseTestingService(repository);
  const project = await tasks.createProject({ name: "Neewer Home", owner: "主责", targets: ["app-neewer-home-android", "app-neewer-home-ios"] });
  const candidate = await tasks.createCandidate({ projectId: project.id, title: "双签发布", owner: "主责" });
  await reachReleaseFlow(tasks, candidate.id);
  const reports = new TestReportService(new InMemoryTestReportRepository([createNeewerHomeRuleSet()]), repository, { baseUrl: "https://zentao.test/", async bugs() { return []; } });
  const report = await reports.generate(candidate.id);
  const admin = { id: "admin-1", username: "admin", displayName: "管理员", roles: ["admin"] as const };
  const superAdmin = { id: "root-1", username: "root", displayName: "超管", roles: ["super_admin"] as const };
  const afterAdmin = await reports.sign(report.id, admin);
  assert.equal(afterAdmin.approvalState, "pending-signature");
  assert.equal((await repository.findCandidate(candidate.id))?.releaseState, "pending-signature");
  await assert.rejects(() => reports.sign(report.id, { ...admin, id: "admin-2", username: "admin-2" }), /管理员签名已存在/);
  const signed = await reports.sign(report.id, superAdmin);
  assert.equal(signed.approvalState, "signed");
  assert.equal(signed.signatures?.length, 2);
  assert.equal((await repository.findCandidate(candidate.id))?.releaseState, "pending-release");
  const launched = await tasks.advanceCandidate(candidate.id, {});
  assert.equal(launched.currentProgress, "release-flow");
  assert.equal(launched.releaseState, "launched");
  assert.equal(launched.progressStatus, "completed");
  await assert.rejects(() => tasks.advanceCandidate(candidate.id, {}), /任务已上线/);
});

test("combined reports wait for lagging platforms and dual signing preserves platforms already awaiting release or online", async () => {
  for (const aheadState of ["pending-release", "launched"] as const) {
    const repository = new InMemoryReleaseTestingRepository();
    await seedReleaseTargets(repository);
    const tasks = new ReleaseTestingService(repository);
    const project = await tasks.createProject({ name: "Neewer Home", owner: "主责", targets: ["app-neewer-home-android", "app-neewer-home-ios"] });
    const candidate = await tasks.createCandidate({ projectId: project.id, title: "混合阶段签发", owner: "主责" });
    const [android, ios] = candidate.linkedTargets as [string, string];
    const mixed = await tasks.updateCandidate(candidate.id, { progress: "install-running", progressStatus: "completed" });
    mixed.targetProgress![ios]!.currentProgress = "release-flow";
    mixed.targetProgress![ios]!.releaseState = aheadState;
    mixed.targetProgress![ios]!.checkpoints["release-flow"].status = "passed";
    await repository.saveCandidate(mixed);
    const onlineBefore = structuredClone(mixed.targetProgress![ios]);
    const reports = new TestReportService(new InMemoryTestReportRepository(), repository, { baseUrl: "https://zentao.test/", async bugs() { return []; } });
    await assert.rejects(reports.generate(candidate.id), /所有平台完成内测/);
    await tasks.advanceCandidate(candidate.id, {});
    const report = await reports.generate(candidate.id);
    assert.deepEqual(report.model.platformResults.map(platform => platform.status), ["completed", "completed"]);
    assert.deepEqual(report.model.platformResults.map(platform => platform.platform), ["android", "ios"]);
    await reports.sign(report.id, { id: "admin", displayName: "管理员", roles: ["admin"] });
    await assert.rejects(tasks.advanceCandidate(candidate.id, {}), /测试报告尚未完成/);
    await reports.sign(report.id, { id: "root", displayName: "超管", roles: ["super_admin"] });
    const signed = (await repository.findCandidate(candidate.id))!;
    assert.equal(signed.releaseState, "pending-release");
    assert.equal(signed.targetProgress![android]!.releaseState, "pending-release");
    assert.deepEqual(signed.targetProgress![ios], onlineBefore);
    const launched = await tasks.advanceCandidate(candidate.id, {});
    assert.equal(launched.releaseState, "launched");
    assert.equal(launched.targetProgress![ios]!.releaseState, "launched");
    if (aheadState === "launched") assert.deepEqual(launched.targetProgress![ios], onlineBefore);
  }
});

test("report compatibility freezes only selected platform devices and rejects unassigned devices", async () => {
  const repository = new InMemoryReleaseTestingRepository();
  await seedReleaseTargets(repository);
  const tasks = new ReleaseTestingService(repository);
  const project = await tasks.createProject({ name: "Neewer Home", owner: "主责", targets: ["app-neewer-home-android"] });
  const candidate = await tasks.createCandidate({ projectId: project.id, title: "Android 回归", owner: "主责" });
  await reachReleaseFlow(tasks, candidate.id);
  const rule = createNeewerHomeRuleSet();
  const reports = new TestReportService(new InMemoryTestReportRepository([rule]), repository, { baseUrl: "https://zentao.test/", async bugs() { return []; } });
  const report = await reports.generate(candidate.id);
  assert.deepEqual(report.model.platformResults.map(target => target.platform), ["android"]);
  assert.equal(report.model.compatibilityTargets.length, 3);
  assert.ok(report.model.compatibilityTargets.every(device => device.platform === "android"));
  const frozen = structuredClone(report);
  rule.compatibilityTargets = [];
  await reports.saveRuleSet(rule);
  assert.deepEqual(await reports.getReport(report.id), frozen);
  const invalid = createNeewerHomeRuleSet();
  Reflect.deleteProperty(invalid.compatibilityTargets[0]!, "platform");
  await assert.rejects(reports.saveRuleSet(invalid), /兼容机型必须配置有效的所属平台/);
});

test("report renderers and HTTP routes expose one frozen report", async () => {
  const releaseRepository = new InMemoryReleaseTestingRepository();
  await seedReleaseTargets(releaseRepository);
  const releaseService = new ReleaseTestingService(releaseRepository);
  const project = await releaseService.createProject({ name: "Neewer Home", owner: "主责", targets: ["app-neewer-home-android"] });
  const candidate = await releaseService.createCandidate({ projectId: project.id, title: "Home route test", owner: "主责" });
  await reachReleaseFlow(releaseService, candidate.id);
  const repository = new InMemoryTestReportRepository([createNeewerHomeRuleSet()]);
  const source = { baseUrl: "https://zentao.test/", async bugs() {
    return [{ id: 7, product: 18, title: "缺陷", priority: 1, severity: 1, status: "active" as const, resolution: "", owner: "开发", openedAt: Date.now() }];
  } };
  const app = createRelayApplication([createTestReportsModule({ repository, releaseRepository, zentao: source })]);
  await app.initialize();

  const rules = await app.http.resolve("GET", "/api/v1/test-reports/rules")!.handle({ method: "GET", url: new URL("http://localhost/api/v1/test-reports/rules"), headers: {}, body: undefined });
  assert.equal(rules.status, 200);
  const latest = () => app.http.resolve("GET", "/api/v1/test-reports")!.handle({ method: "GET", url: new URL(`http://localhost/api/v1/test-reports?candidateId=${candidate.id}`), headers: {}, body: undefined });
  assert.equal((await latest()).body, null);
  const generated = await app.http.resolve("POST", "/api/v1/test-reports")!.handle({ method: "POST", url: new URL("http://localhost/api/v1/test-reports"), headers: {}, body: { candidateId: candidate.id } });
  assert.equal(generated.status, 201);
  const report = generated.body as Awaited<ReturnType<TestReportService["generate"]>>;
  assert.equal(((await latest()).body as typeof report).id, report.id);
  assert.match(renderTestReportPage(report), /NEEWER Home|Neewer Home/);
  assert.match(renderTestReportMarkdown(report), /报告指纹/);

  const page = await app.http.resolve("GET", `/api/v1/test-reports/${report.id}/page`)!.handle({ method: "GET", url: new URL(`http://localhost/api/v1/test-reports/${report.id}/page`), headers: {}, body: undefined });
  assert.equal(page.contentType, "text/html");
  const download = await app.http.resolve("GET", `/api/v1/test-reports/${report.id}/download`)!.handle({ method: "GET", url: new URL(`http://localhost/api/v1/test-reports/${report.id}/download?format=md`), headers: {}, body: undefined });
  assert.equal(download.status, 200);
  const chunks: Uint8Array[] = [];
  for await (const chunk of download.body as AsyncIterable<Uint8Array>) chunks.push(chunk);
  assert.match(Buffer.concat(chunks).toString("utf8"), /测试结论/);
  const missing = await app.http.resolve("GET", "/api/v1/test-reports/not-found")!.handle({ method: "GET", url: new URL("http://localhost/api/v1/test-reports/not-found"), headers: {}, body: undefined });
  assert.equal(missing.status, 404);
  await app.dispose();

  const configured = createConfiguredTestReportsModule({ qaReport: undefined }, { releaseRepository });
  assert.equal(configured.name, "test-reports");
});
