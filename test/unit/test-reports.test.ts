import { advanceTask, prepareTaskStage, updatePlatformStatuses } from "../helpers/release-testing-fixture.js";
import assert from "node:assert/strict";
import test from "node:test";
import { InMemoryReleaseTestingRepository } from "../../src/release-testing/repository.js";
import { ReleaseTestingService } from "../../src/release-testing/service.js";
import { createRelayApplication } from "../../src/application.js";
import { InMemoryTestReportRepository, PostgresTestReportRepository } from "../../src/test-reports/repository.js";
import type { SqlExecutor } from "../../src/storage/database.js";
import { createNeewerHomeRuleSet } from "../../src/test-reports/rules.js";
import { fixtureReportOwner, OwnerReportFixture as TestReportService } from "../helpers/owner-report-fixture.js";
import { supportsProgressStatus, type ReleaseCandidate } from "../../src/release-testing/types.js";
import { createConfiguredTestReportsModule, createTestReportsModule } from "../../src/test-reports/module.js";
import { renderTestReportMarkdown, renderTestReportPage } from "../../src/test-reports/page.js";
import { seedReleaseTargets } from "../helpers/release-testing-fixture.js";

test("Postgres report and task writes use one locked transaction and roll back together", async () => {
  const commands: string[] = [];
  const client = { async query(sql: string) { commands.push(sql); return { rows: [], rowCount: 0, command: "", oid: 0, fields: [] }; } } as SqlExecutor;
  const database = { query: client.query, async withConnection<T>(run: (connection: SqlExecutor) => Promise<T>) { return run(client); } };
  const reports = new PostgresTestReportRepository(database);
  const tasks = new InMemoryReleaseTestingRepository();
  await seedReleaseTargets(tasks);
  const service = new ReleaseTestingService(tasks);
  const project = await service.createProject({ name: "Neewer Home", owner: "主责", apps: ["Neewer Home"] });
  const created = await service.createCandidate({ projectId: project.id, title: "原子签发", owner: "主责" });
  const candidate = await reachReleaseFlow(service, created.id);
  const report = await new TestReportService(new InMemoryTestReportRepository(), tasks, { baseUrl: "https://zentao.test", async bugs() { return []; } }).generate(candidate.id);
  const callback: Parameters<typeof reports.withTaskLock<string>>[2] = async (scopedReports, scopedTasks) => {
    await scopedReports.saveReport(report);
    await scopedTasks.saveCandidate(candidate);
    return "saved";
  };
  assert.equal(await reports.withTaskLock("task", tasks, callback), "saved");
  assert.equal(commands[0], "BEGIN");
  assert.match(commands[1]!, /FOR UPDATE/);
  assert.match(commands[2]!, /test_report_runs.*FOR UPDATE/s);
  assert.match(commands[3]!, /INSERT INTO test_report_runs/);
  assert.match(commands[4]!, /INSERT INTO release_testing_candidates/);
  assert.equal(commands.at(-1), "COMMIT");
  commands.length = 0;
  await assert.rejects(reports.withTaskLock("task", tasks, async (scopedReports, scopedTasks) => { await callback(scopedReports, scopedTasks); throw new Error("storage failed"); }), /storage failed/);
  assert.equal(commands.at(-1), "ROLLBACK");
  await assert.rejects(new PostgresTestReportRepository(client).withTaskLock("task", tasks, callback), /transaction connection/);
});

test("report generation and a single signature serialize, reject stale snapshots and recover from persistence failures", async () => {
  class FailingTasks extends InMemoryReleaseTestingRepository {
    fail = false;
    override async saveCandidate(value: ReleaseCandidate) {
      if (this.fail && value.releaseState === "pending-release") throw new Error("task storage unavailable");
      await super.saveCandidate(value);
    }
  }
  const repository = new FailingTasks();
  await seedReleaseTargets(repository);
  const tasks = new ReleaseTestingService(repository);
  const project = await tasks.createProject({ name: "Neewer Home", owner: "主责", apps: ["Neewer Home"] });
  const task = await tasks.createCandidate({ projectId: project.id, title: "报告并发与快照校验", owner: "主责" });
  await reachReleaseFlow(tasks, task.id);
  const reportRepository = new InMemoryTestReportRepository();
  const service = new TestReportService(reportRepository, repository, { baseUrl: "https://zentao.test/", async bugs() { return []; } });
  const [first, repeated] = await Promise.all([service.generate(task.id), service.generate(task.id)]);
  assert.equal(first!.id, repeated!.id);
  const admin = { id: "admin", displayName: "管理员", roles: ["admin"] as const };
  const root = { id: "root", displayName: "超管", roles: ["super_admin"] as const };
  await service.submit(first!.id);
  await assert.rejects(service.sign(first!.id, { ...admin, roles: ["member"] }), /只有管理员/);
  await service.sign(first!.id, admin);
  await assert.rejects(service.generate(task.id), /所选平台须处于报告准备/);
  const frozen = await service.getReport(first!.id);
  assert.equal(frozen.id, first!.id);
  assert.equal(frozen.signatures?.length, 1);
  await assert.rejects(service.sign(first!.id, { ...admin, roles: ["super_admin"] }), /已签发/);
  await tasks.updateCandidate(task.id, { requirement: { source: "text", summary: "签名后变更的范围" } });
  assert.match((await service.getLatestReport(task.id))!.signingBlockedReason!, /重新生成报告/);
  await assert.rejects(service.sign(first!.id, root), /重新生成报告/);
  const replacement = await service.generate(task.id);
  assert.notEqual(replacement.id, first!.id);
  assert.deepEqual(replacement.signatures, []);
  await assert.rejects(service.sign(first!.id, root), /最新报告/);
  await service.submit(replacement.id);
  repository.fail = true;
  await assert.rejects(service.sign(replacement.id, root), /storage unavailable/);
  assert.equal((await service.getReport(replacement.id)).signatures?.length, 0);
  assert.equal((await repository.findCandidate(task.id))!.releaseState, "pending-signature");
  repository.fail = false;
  await service.sign(replacement.id, root);
  assert.equal((await repository.findCandidate(task.id))!.releaseState, "pending-release");

  const concurrent = await tasks.createCandidate({ projectId: project.id, title: "同时签发", owner: "主责" });
  await reachReleaseFlow(tasks, concurrent.id);
  const report = await service.generate(concurrent.id);
  await service.submit(report.id);
  const results = await Promise.allSettled([service.sign(report.id, admin), service.sign(report.id, root)]);
  assert.equal(results.filter(result => result.status === "fulfilled").length, 1);
  assert.equal((await service.getReport(report.id)).signatures?.length, 1);
  assert.equal((await repository.findCandidate(concurrent.id))!.releaseState, "pending-release");
});

test("a task change during generation or altered report contents cannot be signed", async () => {
  const repository = new InMemoryReleaseTestingRepository();
  await seedReleaseTargets(repository);
  const tasks = new ReleaseTestingService(repository);
  const project = await tasks.createProject({ name: "Neewer Home", owner: "主责", apps: ["Neewer Home"] });
  const task = await tasks.createCandidate({ projectId: project.id, title: "生成期间变更", owner: "主责" });
  await reachReleaseFlow(tasks, task.id);
  let modification: Promise<ReleaseCandidate> | undefined;
  let modify = true;
  const reports = new InMemoryTestReportRepository();
  const service = new TestReportService(reports, repository, { baseUrl: "https://zentao.test/", async bugs() {
    if (modify) modification = tasks.updateCandidate(task.id, { title: "范围已调整" });
    return [];
  } });
  const beforeEdit = await service.generate(task.id);
  await modification;
  await assert.rejects(service.sign(beforeEdit.id, { id: "admin", roles: ["admin"] }), /重新生成/);
  assert.equal((await repository.findCandidate(task.id))!.title, "范围已调整");
  modify = false;
  const report = await service.generate(task.id);
  report.model.document.taskTitle = "被篡改的标题";
  await reports.saveReport(report);
  await assert.rejects(service.sign(report.id, { id: "admin", roles: ["admin"] }), /校验失败/);
  const repaired = await service.generate(task.id);
  assert.notEqual(repaired.id, report.id);
  assert.equal(repaired.model.document.taskTitle, "范围已调整");
  assert.equal((await service.generate(task.id)).id, repaired.id);
});

test("restoring task contents creates a current report instead of reviving a superseded report", async () => {
  const repository = new InMemoryReleaseTestingRepository();
  await seedReleaseTargets(repository);
  const tasks = new ReleaseTestingService(repository);
  const project = await tasks.createProject({ name: "Neewer Home", owner: "主责", apps: ["Neewer Home"] });
  const task = await tasks.createCandidate({ projectId: project.id, title: "原始内容", owner: "主责" });
  const original = await reachReleaseFlow(tasks, task.id);
  const reports = new InMemoryTestReportRepository();
  const service = new TestReportService(reports, repository, { baseUrl: "https://zentao.test/", async bugs() { return []; } });
  const first = await service.generate(task.id);
  await tasks.updateCandidate(task.id, { title: "变更内容" });
  const changed = await service.generate(task.id);
  await repository.saveCandidate(original);
  const restored = await service.generate(task.id);
  assert.notEqual(restored.id, first.id);
  assert.notEqual(restored.id, changed.id);
  assert.equal((await service.getLatestReport(task.id))?.id, restored.id);
  await assert.rejects(service.sign(first.id, { id: "admin", roles: ["admin"] }), /最新报告/);
  await service.submit(restored.id);
  assert.equal((await service.sign(restored.id, { id: "admin", roles: ["admin"] })).signatures?.length, 1);
});

async function reachReleaseFlow(service: ReleaseTestingService, candidateId: string): Promise<ReleaseCandidate> {
  for (let index = 0; index < 5; index += 1) {
    const current = (await service.board()).candidates.find(candidate => candidate.id === candidateId);
    assert(current);
    if (supportsProgressStatus(current.currentProgress)) await updatePlatformStatuses(service, candidateId, { progressStatus: "completed" });
    await advanceTask(service, candidateId, {});
  }
  const candidate = (await service.board()).candidates.find(value => value.id === candidateId);
  assert(candidate);
  return candidate;
}

test("Neewer Home report uses current task sources and unresolved ZenTao BUGs", async () => {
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
  assert.deepEqual(report.model.document.clientVersions, []);
  assert.equal(report.model.versionContents.length, 0);
  assert.equal(report.model.regressionScopeText, "");
  assert.deepEqual(report.model.compatibilitySystems?.map(system => system.versionId), ["android-10", "android-11", "android-12", "android-13", "android-14", "android-15", "android-16", "android-17", "ios-15", "ios-16", "ios-17", "ios-18", "ios-26", "ios-27"]);
  assert.deepEqual(report.model.bugs.map(item => item.id), [1001]);
  assert.equal(report.model.conclusion.status, "pending");
  assert.equal(report.fingerprint.length, 64);
  assert.match(report.model.dataQualityWarnings.join("\n"), /需求说明尚未填写/);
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

test("release-flow reports await signature and a source failure preserves the task and last report", async () => {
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
  assert.equal(report.model.conclusion.status, "pending");
  assert.deepEqual(report.model.conclusion.gateReasons, []);
  assert.deepEqual(report.model.platformResults.map(item => item.progress), ["install-running", "install-running"]);
  assert.deepEqual(report.model.platformResults.map(item => item.status), ["completed", "completed"]);
  assert.match(report.model.dataQualityWarnings.join("\n"), /需求说明尚未填写，也未上传需求附件/);
  assert.equal(report.approvalState, "draft");
  assert.deepEqual(await repository.findCandidate(candidate.id), { ...pendingSignature, assignees: { ownerId: "fixture-owner-person", supportIds: [], relatedIds: [] } });
  assert.equal((await reports.getLatestReport(candidate.id))?.id, report.id);
  assert.equal(reads, 1);
  assert.equal((await reports.generate(candidate.id)).id, report.id);
  fail = true;
  await assert.rejects(reports.generate(candidate.id), /禅道未解决 BUG 查询失败/);
  assert.equal((await reports.getLatestReport(candidate.id))?.id, report.id);
  assert.deepEqual(await repository.findCandidate(candidate.id), { ...pendingSignature, assignees: { ownerId: "fixture-owner-person", supportIds: [], relatedIds: [] } });
  await assert.rejects(reports.getLatestReport("missing-task"), /was not found/);
});

test("a signature authorizes covered platforms and each platform confirms launch", async () => {
  const repository = new InMemoryReleaseTestingRepository();
  await seedReleaseTargets(repository);
  const tasks = new ReleaseTestingService(repository);
  const project = await tasks.createProject({ name: "Neewer Home", owner: "主责", targets: ["app-neewer-home-android", "app-neewer-home-ios"] });
  const candidate = await tasks.createCandidate({ projectId: project.id, title: "单人签发发布", owner: "主责" });
  await reachReleaseFlow(tasks, candidate.id);
  const reports = new TestReportService(new InMemoryTestReportRepository([createNeewerHomeRuleSet()]), repository, { baseUrl: "https://zentao.test/", async bugs() { return []; } });
  const report = await reports.generate(candidate.id);
  const admin = { id: "admin-1", username: "admin", displayName: "管理员", roles: ["admin"] as const };
  const superAdmin = { id: "root-1", username: "root", displayName: "超管", roles: ["super_admin"] as const };
  await reports.submit(report.id);
  const afterAdmin = await reports.sign(report.id, admin);
  assert.equal(afterAdmin.approvalState, "signed");
  assert.equal((await repository.findCandidate(candidate.id))?.releaseState, "pending-release");
  await assert.rejects(() => reports.sign(report.id, { ...admin, id: "admin-2", username: "admin-2" }), /已签发/);
  await assert.rejects(reports.sign(report.id, superAdmin), /已签发/);
  const signed = await reports.getReport(report.id);
  assert.equal(signed.approvalState, "signed");
  assert.equal(signed.signatures?.length, 1);
  assert.equal((await repository.findCandidate(candidate.id))?.releaseState, "pending-release");
  const launched = await advanceTask(tasks, candidate.id, {});
  assert.equal(launched.currentProgress, "release-flow");
  assert.equal(launched.releaseState, "launched");
  assert.equal(launched.progressStatus, "completed");
  await assert.rejects(() => advanceTask(tasks, candidate.id, {}), /已上线/);
});

test("scoped reports preserve platforms already awaiting release or online", async () => {
  for (const aheadState of ["pending-release", "launched"] as const) {
    const repository = new InMemoryReleaseTestingRepository();
    await seedReleaseTargets(repository);
    const tasks = new ReleaseTestingService(repository);
    const project = await tasks.createProject({ name: "Neewer Home", owner: "主责", targets: ["app-neewer-home-android", "app-neewer-home-ios"] });
    const candidate = await tasks.createCandidate({ projectId: project.id, title: "混合阶段签发", owner: "主责" });
    const [android, ios] = candidate.linkedTargets as [string, string];
    const mixed = await prepareTaskStage(tasks, candidate.id, { progress: "install-running", progressStatus: "completed" });
    mixed.targetProgress![ios]!.currentProgress = "release-flow";
    mixed.targetProgress![ios]!.releaseState = aheadState;
    mixed.targetProgress![ios]!.checkpoints["release-flow"].status = "passed";
    await repository.saveCandidate(mixed);
    const onlineBefore = structuredClone(mixed.targetProgress![ios]);
    const reports = new TestReportService(new InMemoryTestReportRepository(), repository, { baseUrl: "https://zentao.test/", async bugs() { return []; } });
    await assert.rejects(reports.generate(candidate.id), /所选平台须处于报告准备/);
    await advanceTask(tasks, candidate.id, {});
    const report = await reports.generate(candidate.id, undefined, [android]);
    assert.deepEqual(report.model.platformResults.map(platform => platform.status), ["completed"]);
    assert.deepEqual(report.model.platformResults.map(platform => platform.platform), ["android"]);
    await reports.submit(report.id);
    await reports.sign(report.id, { id: "admin", displayName: "管理员", roles: ["admin"] });
    const signed = (await repository.findCandidate(candidate.id))!;
    assert.equal(signed.releaseState, "pending-release");
    assert.equal(signed.targetProgress![android]!.releaseState, "pending-release");
    assert.deepEqual(signed.targetProgress![ios], onlineBefore);
    const launched = await advanceTask(tasks, candidate.id, {});
    assert.equal(launched.releaseState, "launched");
    assert.equal(launched.targetProgress![ios]!.releaseState, "launched");
    if (aheadState === "launched") assert.deepEqual(launched.targetProgress![ios], onlineBefore);
  }
});

test("report freezes the current system matrix and rejects invalid rule platform input", async () => {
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
  assert.ok(report.model.compatibilitySystems.every(system => system.platform === "android"));
  const frozen = structuredClone(report);
  rule.compatibilityTargets = [];
  await reports.saveRuleSet(rule);
  assert.deepEqual((await reports.getReport(report.id)).model, frozen.model);
  const invalid = createNeewerHomeRuleSet();
  invalid.compatibilityTargets = [{ platform: "ios", deviceType: "手机", model: "旧机型", systemVersion: "旧系统", enabled: true }];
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
  await releaseRepository.savePersonnel([{ id: "owner", name: "主责", userId: fixtureReportOwner.personnelUserId, enabled: true, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() }]);
  const owned = (await releaseRepository.findCandidate(candidate.id))!; owned.assignees = { ownerId: "owner", supportIds: [], relatedIds: [] }; await releaseRepository.saveCandidate(owned);
  const generated = await app.http.resolve("POST", "/api/v1/test-reports")!.handle({ method: "POST", url: new URL("http://localhost/api/v1/test-reports"), headers: {}, principal: { ...fixtureReportOwner, kind: "user", groups: [], permissions: [] }, body: { candidateId: candidate.id, targetIds: candidate.linkedTargets } });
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
