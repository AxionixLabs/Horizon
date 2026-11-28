import assert from "node:assert/strict";
import test from "node:test";
import { Client } from "pg";
import { PostgresTestReportRepository } from "../../src/test-reports/repository.js";
import { PostgresReleaseTestingRepository } from "../../src/release-testing/repository.js";
import { TestReportService } from "../../src/test-reports/service.js";
import { reportDeletionVersion } from "../../src/test-reports/report-list.js";
import { ReleaseTestingService } from "../../src/release-testing/service.js";
import { prepareTaskStage } from "../helpers/release-testing-fixture.js";
import { flowActor, releaseFlowHttp } from "../helpers/release-flow-http.js";
import type { SqlExecutor } from "../../src/storage/database.js";

const databaseUrl = process.env.RELAYHUB_TEST_REPORT_DATABASE_URL;
test("PostgreSQL deletes report content atomically, persists the version barrier and retains no downloadable snapshot", { skip: !databaseUrl }, async () => {
  const client = new Client({ connectionString: databaseUrl }); await client.connect();
  const f = await releaseFlowHttp();
  try {
    await client.query(`CREATE TEMP TABLE test_report_runs (id text PRIMARY KEY, candidate_id text NOT NULL, project_id text NOT NULL, status text NOT NULL, data jsonb NOT NULL, generated_at timestamptz NOT NULL)`);
    await client.query(`CREATE TEMP TABLE release_testing_candidates (id text PRIMARY KEY, project_id text NOT NULL, data jsonb NOT NULL, updated_at timestamptz NOT NULL)`);
    const database = { query: client.query.bind(client), withConnection: <T>(run: (executor: SqlExecutor) => Promise<T>) => run(client) };
    const reports = new PostgresTestReportRepository(database), tasks = new PostgresReleaseTestingRepository(database), service = new TestReportService(reports, tasks);
    const task = await f.create();
    await prepareTaskStage(new ReleaseTestingService(f.repository), task.id, { progress: "install-running", progressStatus: "completed" });
    await f.advance(task.id); const old = await f.generate(task.id);
    await f.update(task.id, { title: "第二份报告" }); const latest = await f.generate(task.id);
    const signed = (await f.submit(latest.id), await f.sign(latest.id, "admin")), before = await f.read(task.id);
    await tasks.saveCandidate(before); await reports.saveReport(old); await reports.saveReport(signed);
    await assert.rejects(reports.withTaskLock(task.id, tasks, async (scopedReports, scopedTasks) => {
      await scopedTasks.saveCandidate({ ...before, title: "必须回滚" });
      await scopedReports.deleteReport({ id: signed.id, candidateId: task.id, projectId: signed.projectId, targetIds: signed.targetIds, generatedAt: signed.generatedAt, deletedAt: new Date().toISOString(), deletedBy: "root" });
      throw new Error("transaction aborted");
    }), /transaction aborted/);
    assert.deepEqual(await tasks.findCandidate(task.id), before);
    assert.equal((await reports.findReport(signed.id))?.approvalState, "signed");
    await service.deleteReport(signed.id, reportDeletionVersion(signed), flowActor());
    const reloaded = new PostgresTestReportRepository(database);
    assert.equal(await reloaded.findReport(signed.id), undefined);
    assert.equal(await reloaded.findLatestReport(task.id), undefined);
    assert.equal(await reloaded.latestReportTime(task.id), signed.generatedAt);
    assert.equal(await reloaded.findReportBySource(task.id, signed.ruleSetId, signed.sourceFingerprint), undefined);
    assert.equal((await tasks.findCandidate(task.id))?.releaseState, "report-preparation");
    const defaults = { query: "", projectId: "", approval: "all" as const, versions: "latest" as const, page: 1, pageSize: 7 };
    assert.equal((await reloaded.listReports(defaults)).total, 0);
    const history = await reloaded.listReports({ ...defaults, versions: "all" });
    assert.equal(history.total, 1); assert.equal(history.items[0]?.isLatest, false);
    const stored = (await client.query<{ data: Record<string, unknown> }>("SELECT data FROM test_report_runs WHERE id = $1", [signed.id])).rows[0]!.data;
    assert.deepEqual(Object.keys(stored).sort(), ["id", "version", "candidateId", "projectId", "targetIds", "generatedAt", "deletedAt", "deletedBy"].sort());
    // An orphan can still be deleted under the report-row lock.
    await client.query("DELETE FROM release_testing_candidates WHERE id = $1", [task.id]);
    await service.deleteReport(old.id, reportDeletionVersion(old), flowActor());
    assert.equal((await reloaded.listReports({ ...defaults, versions: "all" })).total, 0);
  } finally { await f.close(); await client.end(); }
});
