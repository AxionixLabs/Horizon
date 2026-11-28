import assert from "node:assert/strict";
import test from "node:test";
import { Client } from "pg";
import { InMemoryTestReportRepository, PostgresTestReportRepository } from "../../src/test-reports/repository.js";
import type { TestReportListQuery } from "../../src/test-reports/types.js";
import { seedReportDirectory } from "../helpers/report-directory-fixture.js";

const databaseUrl = process.env.RELAYHUB_TEST_REPORT_DATABASE_URL;
test("PostgreSQL report pagination and latest identity match the in-memory repository on persisted snapshots", { skip: !databaseUrl }, async () => {
  const client = new Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    // A session-local table shadows production storage; no existing table is changed.
    await client.query(`CREATE TEMP TABLE test_report_runs (
      id text PRIMARY KEY, candidate_id text NOT NULL, project_id text NOT NULL,
      status text NOT NULL, data jsonb NOT NULL, generated_at timestamptz NOT NULL
    )`);
    const postgres = new PostgresTestReportRepository(client), memory = new InMemoryTestReportRepository();
    const defaults: TestReportListQuery = { query: "", projectId: "", approval: "all", versions: "latest", page: 1, pageSize: 7 };
    assert.deepEqual(await postgres.listReports(defaults), await memory.listReports(defaults));
    const reports = await seedReportDirectory(postgres);
    reports[0]!.approvalState = "returned";
    await postgres.saveReport(reports[0]!);
    for (const report of reports) await memory.saveReport(report);
    const patches: Partial<TestReportListQuery>[] = [{}, { versions: "all" }, { page: 2 }, { page: 999 }, { pageSize: 1 },
      { versions: "all", page: 2 }, { approval: "signed" }, { approval: "draft" }, { approval: "draft", versions: "all", pageSize: 1, page: 2 }, { approval: "pending-signature", projectId: "home" },
      { query: "STUDIO" }, { query: "测试主责甲" }, { query: "100%_", versions: "all" }, { query: "' OR 1=1 --" },
      { query: "不存在", page: 999 }, { projectId: "missing" }];
    for (const patch of patches) assert.deepEqual(await postgres.listReports({ ...defaults, ...patch }), await memory.listReports({ ...defaults, ...patch }), JSON.stringify(patch));
    // Equal timestamps still choose the same stable ID; filtering cannot promote history.
    const replacement = structuredClone(reports[9]!); replacement.id = "zz-newest-pending";
    replacement.approvalState = "pending-signature"; replacement.signatures = []; delete replacement.signedAt;
    await postgres.saveReport(replacement); await memory.saveReport(replacement);
    for (const approval of ["all", "signed", "pending-signature"] as const) {
      assert.deepEqual(await postgres.listReports({ ...defaults, approval }), await memory.listReports({ ...defaults, approval }));
    }
    // Recreate the repository to verify results come from storage, including earlier versions.
    assert.deepEqual(await new PostgresTestReportRepository(client).listReports({ ...defaults, versions: "all", page: 2 }), await memory.listReports({ ...defaults, versions: "all", page: 2 }));
  } finally { await client.end(); }
});
