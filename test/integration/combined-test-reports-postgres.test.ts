import assert from "node:assert/strict";
import test from "node:test";
import { Client } from "pg";
import { PostgresTestReportRepository, InMemoryTestReportRepository } from "../../src/test-reports/repository.js";
import { PostgresReleaseTestingRepository } from "../../src/release-testing/repository.js";
import { TestReportService } from "../../src/test-reports/service.js";
import { reportDeletionVersion } from "../../src/test-reports/report-list.js";
import { ReleaseTestingService } from "../../src/release-testing/service.js";
import type { SqlExecutor } from "../../src/storage/database.js";
import type { TestReportListQuery } from "../../src/test-reports/types.js";
import { flowActor, releaseFlowHttp } from "../helpers/release-flow-http.js";
import { prepareTaskStage } from "../helpers/release-testing-fixture.js";

const databaseUrl = process.env.RELAYHUB_TEST_REPORT_DATABASE_URL;
test("PostgreSQL shares report identity across requirements, commits every member atomically and preserves deletion barriers", { skip: !databaseUrl }, async () => {
  const client = new Client({ connectionString: databaseUrl }); await client.connect();
  const f = await releaseFlowHttp();
  try {
    await client.query(`CREATE TEMP TABLE test_report_runs (id text PRIMARY KEY, candidate_id text NOT NULL, project_id text NOT NULL, status text NOT NULL, data jsonb NOT NULL, generated_at timestamptz NOT NULL);
      CREATE TEMP TABLE test_report_rule_sets (id text PRIMARY KEY, project_name text NOT NULL, version integer NOT NULL, data jsonb NOT NULL, updated_at timestamptz NOT NULL);
      CREATE TEMP TABLE release_testing_candidates (id text PRIMARY KEY, project_id text NOT NULL, data jsonb NOT NULL, updated_at timestamptz NOT NULL);
      CREATE TEMP TABLE release_testing_projects (id text PRIMARY KEY, data jsonb NOT NULL, updated_at timestamptz NOT NULL);
      CREATE TEMP TABLE release_testing_settings (key text PRIMARY KEY, data jsonb NOT NULL, updated_at timestamptz NOT NULL);
      CREATE TEMP TABLE release_testing_attachments (id text PRIMARY KEY, candidate_id text, file_name text, media_type text, size integer, data bytea, created_at timestamptz, category text, target_id text, uploaded_by jsonb)`);
    const database = { query: client.query.bind(client), withConnection: <T>(run: (executor: SqlExecutor) => Promise<T>) => run(client) };
    const reports = new PostgresTestReportRepository(database), tasks = new PostgresReleaseTestingRepository(database), memory = new InMemoryTestReportRepository();
    const service = new TestReportService(reports, tasks, { baseUrl: "https://zentao.test/", async bugs() { return []; } });
    const a = await f.create(["home-android"], "需求 A"), b = await f.create(["home-android"], "需求 B");
    for (const task of [a, b]) {
      await prepareTaskStage(new ReleaseTestingService(f.repository), task.id, { progress: "release-flow" });
      await tasks.saveCandidate(await f.read(task.id));
    }
    for (const project of await f.repository.listProjects()) await tasks.saveProject(project);
    for (const rule of await f.reports.listRuleSets()) await reports.saveRuleSet(rule);
    await tasks.savePersonnel(await f.repository.listPersonnel()); await tasks.saveTargets(await f.repository.listTargets());
    const previous = await service.generate(b.id, undefined, ["home-android"], flowActor());
    await memory.saveReport(previous);
    const report = await service.generate(a.id, undefined, undefined, flowActor(), undefined,
      { version: "1.3.0", candidateIds: [a.id, b.id], platforms: ["android"] });
    assert.equal((await service.getReport(report.id)).model.release?.version, "1.3.0");
    await memory.saveReport(report);
    for (const id of [a.id, b.id]) {
      assert.equal((await new PostgresTestReportRepository(database).findLatestReport(id, "home-android"))?.id, report.id);
      assert.equal((await reports.findReportBySource(id, report.ruleSetId, report.sourceFingerprint))?.id, report.id);
      assert.equal(await reports.latestReportTime(id), report.generatedAt);
    }
    const defaults: TestReportListQuery = { query: "", projectId: "", approval: "all", versions: "latest", page: 1, pageSize: 7 };
    for (const patch of [{}, { versions: "all" as const }, { query: "需求 B" }, { pageSize: 1, page: 2 }]) {
      assert.deepEqual(await reports.listReports({ ...defaults, ...patch }), await memory.listReports({ ...defaults, ...patch }));
    }
    const before = await tasks.listCandidates();
    await assert.rejects(reports.withTaskLocks([b.id, a.id], tasks, async (lockedReports, lockedTasks) => {
      for (const task of before) await lockedTasks.saveCandidate({ ...task, title: "不可残留的变更" });
      await lockedReports.deleteReport({ id: report.id, candidateId: a.id, scopes: report.scopes!, projectId: report.projectId,
        targetIds: report.targetIds, generatedAt: report.generatedAt, deletedAt: new Date().toISOString(), deletedBy: "root" });
      throw new Error("abort all members");
    }), /abort all members/);
    assert.deepEqual(await tasks.listCandidates(), before); assert.ok(await reports.findReport(report.id));
    const pending = await service.changeApplication(report.id, "submit", 0, flowActor());
    // Fail on the last member so the transaction has already written another task.
    const last = report.scopes!.at(-1)!.candidateId;
    await client.query(`CREATE FUNCTION pg_temp.reject_report_release() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN IF NEW.id = '${last}' AND NEW.data->>'releaseState' = 'pending-release' THEN RAISE EXCEPTION 'injected release failure'; END IF; RETURN NEW; END $$`);
    await client.query("CREATE TRIGGER reject_release BEFORE UPDATE ON release_testing_candidates FOR EACH ROW EXECUTE FUNCTION pg_temp.reject_report_release()");
    await assert.rejects(service.sign(report.id, flowActor("admin"), pending.reviewRevision), /injected release failure/);
    for (const id of [a.id, b.id]) assert.equal((await tasks.findCandidate(id))?.releaseState, "pending-signature");
    assert.equal((await reports.findReport(report.id))?.approvalState, "pending-signature");
    await client.query("DROP TRIGGER reject_release ON release_testing_candidates");
    const signed = await service.sign(report.id, flowActor("admin"), pending.reviewRevision);
    for (const id of [a.id, b.id]) assert.equal((await tasks.findCandidate(id))?.releaseState, "pending-release");
    await service.deleteReport(signed.id, reportDeletionVersion(signed), flowActor());
    for (const id of [a.id, b.id]) {
      assert.equal(await reports.findLatestReport(id), undefined);
      assert.equal((await tasks.findCandidate(id))?.releaseState, "report-preparation");
      assert.ok((await reports.listTaskReportRecords(id)).some(item => item.id === report.id && "deletedAt" in item));
    }
    assert.equal((await reports.listReports(defaults)).total, 0, "deletion cannot revive the older single-task report");
  } finally { await f.close(); await client.end(); }
});
