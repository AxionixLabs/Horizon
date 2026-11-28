import assert from "node:assert/strict";
import test from "node:test";
import { ReleaseTestingService } from "../../src/release-testing/service.js";
import type { ReportInbox, TestReport } from "../../src/test-reports/types.js";
import { releaseFlowHttp } from "../helpers/release-flow-http.js";
import { prepareTaskStage } from "../helpers/release-testing-fixture.js";

test("signing inbox follows applications, permissions, returns, revisions and invalidation", async () => {
  const f = await releaseFlowHttp();
  try {
    const inbox = (actor = "root2") => f.json<ReportInbox>("/api/v1/test-reports/inbox", "GET", undefined, actor);
    assert.deepEqual(await inbox(), { items: [] });
    const task = await f.create();
    await prepareTaskStage(new ReleaseTestingService(f.repository), task.id, { progress: "release-flow" });
    const draft = await f.generate(task.id);
    assert.equal((await inbox()).items[0]?.state, "draft");
    assert.equal((await inbox()).items[0]?.canSign, false);
    const pending = await f.submit(draft.id);
    const current = (await inbox()).items;
    assert.equal(current.length, 1, "three platforms count as one report");
    assert.equal(current[0]?.canSign, true);
    assert.equal(current[0]?.requestedAt, pending.application?.requestedAt);
    assert.equal(current[0]?.requestedBy, "root");
    assert.equal((await inbox("member")).items[0]?.canSign, false);
    assert.equal((await inbox("member")).items[0]?.state, "pending-signature");
    assert.equal("model" in current[0]!, false, "inbox sends receipts, not full document snapshots");
    const withdrawn = await f.json<TestReport>(`/api/v1/test-reports/${draft.id}/withdraw`, "POST", { expectedRevision: pending.reviewRevision ?? 0 });
    assert.equal((await inbox()).items[0]?.state, "draft");
    assert.equal((await inbox()).items[0]?.canSign, false);
    const resubmitted = await f.submit(withdrawn.id);
    const returned = await f.json<TestReport>(`/api/v1/test-reports/${draft.id}/return`, "POST", { reason: "请核对回归范围", expectedReviewRevision: resubmitted.reviewRevision ?? 0 }, "root2");
    assert.equal((await inbox()).items[0]?.state, "returned");
    assert.equal((await inbox()).items[0]?.canSign, false);
    const revised = await f.json<TestReport>(`/api/v1/test-reports/${draft.id}/revise`, "POST", { expectedRevision: returned.reviewRevision ?? 0 });
    assert.deepEqual((await inbox()).items.map(item => item.id), [revised.id]);
    await f.submit(revised.id); await f.sign(revised.id, "root2");
    assert.equal((await inbox()).items[0]?.state, "signed");
    assert.equal((await inbox()).items[0]?.canSign, false);
    const changed = await f.read(task.id);
    changed.targetProgress![changed.linkedTargets[0]!]!.releaseReportId = "another-report";
    await f.repository.saveCandidate(changed);
    assert.equal((await inbox()).items[0]?.state, "invalid");
    assert.equal((await inbox()).items[0]?.approvalState, "signed", "availability must not overwrite the approval history shown by task receipts");
    assert.ok((await inbox()).items[0]?.invalidReason);
    assert.equal((await inbox()).items[0]?.canSign, false);
    await f.repository.deleteCandidate(task.id);
    assert.deepEqual(await inbox(), { items: [] });
    const original = f.reports.listReports;
    f.reports.listReports = async () => { throw new Error("private storage failure"); };
    assert.deepEqual(await f.json("/api/v1/test-reports/inbox", "GET", undefined, "root", 500), { error: "签发夹暂时无法同步，请重试" });
    f.reports.listReports = original;
  } finally { await f.close(); }
});

test("inbox excludes partially replaced reports and reads all pages in oldest-application order", async () => {
  const f = await releaseFlowHttp();
  try {
    const service = new ReleaseTestingService(f.repository);
    const task = await f.create();
    await prepareTaskStage(service, task.id, { progress: "release-flow" });
    const combined = await f.generate(task.id);
    const scoped = await f.generate(task.id, 201, "root", ["home-ios"]);
    assert.deepEqual((await f.json<ReportInbox>("/api/v1/test-reports/inbox")).items.map(item => item.id), [scoped.id]);
    const ids: string[] = [];
    for (let index = 0; index < 51; index++) {
      const next = await f.create(["home-android"], `排队报告 ${index}`);
      await prepareTaskStage(service, next.id, { progress: "release-flow" });
      const draft = await f.generate(next.id);
      const report = await f.submit(draft.id);
      report.application!.requestedAt = new Date(Date.UTC(2026, 10, 1, 0, index)).toISOString();
      await f.reports.saveReport(report);
      ids.push(report.id);
    }
    const result = await f.json<ReportInbox>("/api/v1/test-reports/inbox");
    assert.deepEqual(result.items.filter(item => item.canSign).map(item => item.id), ids);
    assert.equal(result.items.length, 52);
    assert.equal(result.items.some(item => item.id === combined.id), false);
    assert.equal(new Set(result.items.map(item => item.id)).size, result.items.length);
  } finally { await f.close(); }
});
