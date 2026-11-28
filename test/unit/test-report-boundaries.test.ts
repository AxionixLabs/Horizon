import { advanceTask, prepareTaskStage } from "../helpers/release-testing-fixture.js";
import assert from "node:assert/strict";
import test from "node:test";
import { InMemoryReleaseTestingRepository, PostgresReleaseTestingRepository } from "../../src/release-testing/repository.js";
import type { SqlExecutor } from "../../src/storage/database.js";
import { ReleaseTestingService } from "../../src/release-testing/service.js";
import { InMemoryTestReportRepository } from "../../src/test-reports/repository.js";
import { OwnerReportFixture as TestReportService } from "../helpers/owner-report-fixture.js";
import { createNeewerHomeRuleSet } from "../../src/test-reports/rules.js";
import type { TestReport } from "../../src/test-reports/types.js";
import { seedReleaseTargets } from "../helpers/release-testing-fixture.js";

const admin = { id: "admin", roles: ["admin"] as const };
const root = { id: "root", roles: ["super_admin"] as const };
async function fixture(reportRepository = new InMemoryTestReportRepository()) {
  const repository = new InMemoryReleaseTestingRepository();
  await seedReleaseTargets(repository);
  const tasks = new ReleaseTestingService(repository);
  const targets = ["app-neewer-home-android", "app-neewer-home-ios"];
  const project = await tasks.createProject({ name: "Neewer Home", owner: "主责", targets });
  const task = await tasks.createCandidate({ projectId: project.id, title: "发布校验", owner: "主责", linkedTargets: [targets[0]!] });
  await prepareTaskStage(tasks, task.id, { progress: "install-running", progressStatus: "completed" });
  await advanceTask(tasks, task.id, {});
  const reports = new TestReportService(reportRepository, repository, { baseUrl: "https://zentao.test", async bugs() { return []; } });
  return { repository, tasks, targets, project, task, reports, reportRepository };
}

test("sorting tasks and saving unchanged content do not invalidate a signature", async () => {
  const f = await fixture();
  await f.tasks.updateCandidate(f.task.id, { linkedTargets: f.targets });
  await prepareTaskStage(f.tasks, f.task.id, { progress: "install-running", progressStatus: "completed" });
  await advanceTask(f.tasks, f.task.id, {});
  const second = await f.tasks.createCandidate({ projectId: f.project.id, title: "其他任务", owner: "主责" });
  const report = await f.reports.generate(f.task.id);
  await f.reports.submit(report.id);
  await f.reports.sign(report.id, admin);
  await f.tasks.reorderCandidates(f.project.id, [second.id, f.task.id]);
  await f.tasks.updateCandidate(f.task.id, { title: f.task.title });
  await f.tasks.updateCandidate(f.task.id, { linkedTargets: [...f.targets].reverse() });
  assert.equal((await f.reports.getLatestReport(f.task.id))?.invalidReason, undefined);
  assert.equal((await f.reports.getReport(report.id)).approvalState, "signed");
  assert.equal((await f.repository.findCandidate(f.task.id))?.releaseState, "pending-release");
});

test("changes after signing require a new report and fresh signatures before launch", async () => {
  const f = await fixture();
  const report = await f.reports.generate(f.task.id);
  await f.reports.submit(report.id);
  await f.reports.sign(report.id, admin);
  await f.tasks.updateCandidate(f.task.id, { testing: { [f.targets[0]!]: { content: "新增回归范围" } } });
  assert.equal((await f.repository.findCandidate(f.task.id))?.releaseState, "report-preparation");
  await assert.rejects(advanceTask(f.tasks, f.task.id, {}), /签发/);
  assert.match((await f.reports.getLatestReport(f.task.id))!.signingBlockedReason!, /重新生成/);
  const next = await f.reports.generate(f.task.id);
  assert.notEqual(next.id, report.id);
  assert.deepEqual(next.signatures, []);
  assert.equal((await f.reports.getReport(report.id)).approvalState, "signed", "the old signed snapshot remains an archive");
});

test("a platform added to a launched task starts at submission without rewinding the online platform", async () => {
  const f = await fixture();
  const report = await f.reports.generate(f.task.id);
  await f.reports.submit(report.id);
  await f.reports.sign(report.id, admin);
  const online = await advanceTask(f.tasks, f.task.id, {});
  const next = await f.tasks.updateCandidate(f.task.id, { linkedTargets: f.targets });
  assert.equal(next.currentProgress, "to-submit");
  assert.equal(next.targetProgress?.[f.targets[1]!]!.currentProgress, "to-submit");
  assert.deepEqual(next.targetProgress?.[f.targets[0]!], online.targetProgress?.[f.targets[0]!]);
  await assert.rejects(f.reports.generate(f.task.id), /所选平台须处于报告准备/);
});

test("report generation rejects disabled and unrelated project rules", async () => {
  const f = await fixture();
  const rule = createNeewerHomeRuleSet();
  rule.id = "another-project"; rule.projectName = "Other";
  await f.reportRepository.saveRuleSet(rule);
  await assert.rejects(f.reports.generate(f.task.id, rule.id), /所属项目/);
  rule.projectName = "Neewer Home"; rule.enabled = false;
  await f.reportRepository.saveRuleSet(rule);
  await assert.rejects(f.reports.generate(f.task.id, rule.id), /未启用/);
});

test("an edit racing the signature preserves the edit and requires approval again", async () => {
  let unlock!: () => void, entered!: () => void;
  const gate = new Promise<void>(resolve => { unlock = resolve; });
  const started = new Promise<void>(resolve => { entered = resolve; });
  class PausedReports extends InMemoryTestReportRepository {
    override async saveReport(report: TestReport) {
      if (report.approvalState === "signed") { entered(); await gate; }
      await super.saveReport(report);
    }
  }
  const f = await fixture(new PausedReports());
  const report = await f.reports.generate(f.task.id);
  await f.reports.submit(report.id);
  const signing = f.reports.sign(report.id, root);
  await started;
  let edited = false;
  const editing = f.tasks.updateCandidate(f.task.id, { title: "并发保存的新内容" }).then(value => { edited = true; return value; });
  await new Promise<void>(resolve => setImmediate(resolve));
  const wasSerialized = !edited;
  unlock();
  await Promise.all([signing, editing]);
  assert.equal(wasSerialized, true);
  const saved = await f.repository.findCandidate(f.task.id);
  assert.equal(saved?.title, "并发保存的新内容");
  assert.equal(saved?.releaseState, "report-preparation");
  await assert.rejects(advanceTask(f.tasks, f.task.id, {}), /签发/);
});

test("all attachment categories invalidate approval, before and after signing", async () => {
  for (const category of ["requirement", "submission", "testing"] as const) {
    const f = await fixture();
    const report = await f.reports.generate(f.task.id);
    await f.reports.submit(report.id);
    await f.reports.sign(report.id, admin);
    await f.tasks.addAttachment(f.task.id, { fileName: "材料.txt", mediaType: "text/plain", size: 1, data: Buffer.from("a") }, category);
    await assert.rejects(f.reports.sign(report.id, root), /重新生成/);
    const replacement = await f.reports.generate(f.task.id);
    assert.notEqual(replacement.id, report.id);
    await f.reports.submit(replacement.id);
    await f.reports.sign(replacement.id, admin);
    const updated = await f.tasks.addAttachment(f.task.id, { fileName: "补充.txt", mediaType: "text/plain", size: 1, data: Buffer.from("b") }, category);
    assert.equal(updated.releaseState, "report-preparation");
  }
});

test("task transactions lock the same candidate row as report signatures and roll back failures", async () => {
  const statements: string[] = [];
  const client = { async query(sql: string) { statements.push(sql); return { rows: [], rowCount: 0, command: "", oid: 0, fields: [] }; } } as SqlExecutor;
  const repository = new PostgresReleaseTestingRepository({ query: client.query, async withConnection<T>(run: (client: SqlExecutor) => Promise<T>) { return run(client); } });
  assert.equal(await repository.withCandidateLock("task", async scoped => { await scoped.findCandidate("task"); return "done"; }), "done");
  assert.equal(statements[0], "BEGIN");
  assert.match(statements[1]!, /release_testing_candidates.*FOR UPDATE/);
  assert.equal(statements.at(-1), "COMMIT");
  statements.length = 0;
  await assert.rejects(repository.withCandidateLock("task", async () => { throw new Error("write failed"); }), /write failed/);
  assert.equal(statements.at(-1), "ROLLBACK");
});


test("report links expose current eligibility without changing frozen content or signing a replacement", async () => {
  const f = await fixture();
  const first = await f.reports.generate(f.task.id);
  await f.tasks.updateCandidate(f.task.id, { title: "新增验证范围" });
  assert.match((await f.reports.getReport(first.id)).signingBlockedReason!, /重新生成/);
  const replacement = await f.reports.generate(f.task.id);
  const archived = await f.reports.getReport(first.id);
  assert.equal(archived.latestReportId, replacement.id);
  assert.deepEqual(archived.model, first.model);
  await assert.rejects(f.reports.sign(first.id, root), /最新报告/);
  await f.reports.submit(replacement.id);
  await f.reports.sign(replacement.id, admin);
  const signed = await f.reports.getReport(replacement.id);
  assert.equal(signed.approvalState, "signed");
  assert.equal(signed.invalidReason, undefined);
  assert.deepEqual(signed.model, replacement.model);
  await f.repository.deleteCandidate(f.task.id);
  const deleted = await f.reports.getReport(replacement.id);
  assert.match(deleted.signingBlockedReason!, /已删除/);
  assert.deepEqual(deleted.model, replacement.model);
  await assert.rejects(f.reports.sign(replacement.id, root), /was not found/);
});
