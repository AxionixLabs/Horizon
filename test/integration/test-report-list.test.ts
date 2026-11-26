import assert from "node:assert/strict";
import test from "node:test";
import { releaseFlowHttp } from "../helpers/release-flow-http.js";
import { seedReportDirectory } from "../helpers/report-directory-fixture.js";
import type { TestReportList } from "../../src/test-reports/types.js";
import { TestReportService } from "../../src/test-reports/service.js";

test("report directory lists latest snapshots, pages all versions, filters literally and never leaks report bodies", async () => {
  const f = await releaseFlowHttp();
  try {
    const reports = await seedReportDirectory(f.reports);
    const list = (query = "", actor = "root") => f.json<TestReportList>(`/api/v1/test-reports/list${query}`, "GET", undefined, actor);
    const first = await list("", "member");
    assert.equal(first.total, 10); assert.equal(first.items.length, 7); assert.equal(first.page, 1);
    assert.equal(first.items[0]!.id, reports[9]!.id);
    assert.equal(first.items.every(item => item.isLatest), true);
    assert.equal(first.projects.length, 2);
    assert.equal("model" in first.items[0]!, false); assert.equal("bugReviews" in first.items[0]!, false);
    assert.deepEqual(first.items[0]!.platforms, ["ios", "android"]);
    const last = await list("?versions=all&page=999");
    assert.equal(last.page, 2); assert.equal(last.total, 11); assert.equal(last.items.length, 4);
    assert.equal(last.items.at(-1)!.isLatest, false); assert.equal(last.items.at(-1)!.reviewCount, 1);
    assert.equal((await list("?approval=signed")).total, 4);
    assert.equal((await list("?approval=signed&versions=all")).total, 5);
    assert.equal((await list("?project=home")).total, 5);
    assert.equal((await list("?q=studio")).total, 5);
    assert.equal((await list(`?q=${encodeURIComponent("测试主责甲")}`)).total, 5);
    assert.equal((await list("?q=100%25_&versions=all")).total, 1);
    assert.equal((await list("?q=100%25_")).total, 0);
    const empty = await list("?q=missing&page=7");
    assert.equal(empty.page, 1); assert.equal(empty.items.length, 0); assert.equal(empty.projects.length, 2);
    const snapshot = await f.reports.findReport(reports[0]!.id);
    first.items[0]!.platforms.push("server");
    assert.deepEqual(await f.reports.findReport(reports[0]!.id), snapshot);
    // A new pending report supersedes the signed one even inside the signed filter.
    const next = structuredClone(reports[9]!); next.id = "directory-newest"; next.generatedAt = "2026-11-27T00:00:00.000Z";
    next.approvalState = "pending-signature"; next.signatures = []; delete next.signedAt;
    await f.reports.saveReport(next);
    assert.equal((await list("?approval=signed")).total, 3);
    assert.equal((await list("?approval=signed&versions=all")).total, 5);
  } finally { await f.close(); }
});

test("report list rejects invalid filters and reports storage failure without exposing backend errors", async () => {
  const f = await releaseFlowHttp();
  try {
    for (const query of ["page=0", "page=-1", "page=1.2", "page=1000001", "pageSize=51", "pageSize=0", "pageSize=", "approval=approved", "versions=old", `q=${"a".repeat(201)}`, `project=${"a".repeat(129)}`]) {
      assert.equal((await f.raw(`/api/v1/test-reports/list?${query}`)).status, 400, query);
    }
    const service = new TestReportService(f.reports, f.repository);
    await assert.rejects(service.listReports({ query: [] }), /筛选/);
    await assert.rejects(service.listReports({ page: {} }), /页码/);
    assert.equal((await service.listReports({ page: 1, pageSize: 2 })).total, 0);
    f.reports.listReports = async () => { throw new Error("postgres://secret.internal/password"); };
    const response = await f.raw("/api/v1/test-reports/list");
    assert.equal(response.status, 500);
    assert.deepEqual(await response.json(), { error: "报告列表暂时无法读取，请重试" });
  } finally { await f.close(); }
});
