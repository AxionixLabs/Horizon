import assert from "node:assert/strict";
import test from "node:test";
import { releaseFlowHttp } from "../helpers/release-flow-http.js";
import { prepareTaskStage } from "../helpers/release-testing-fixture.js";
import { ReleaseTestingService } from "../../src/release-testing/service.js";
import type { ReportTaskWorkspace, ReportVersionEntry, TestReport, TestReportList } from "../../src/test-reports/types.js";
import { reportLifecycle } from "../../src/test-reports/presentation.js";
import { renderReportStateRailContent } from "../../src/test-reports/view/lifecycle.js";
import { renderReportApproval } from "../../src/test-reports/view/review.js";
import { reportDeletionVersion } from "../../src/test-reports/report-list.js";

async function fixture() {
  const f = await releaseFlowHttp();
  const task = await f.create();
  await prepareTaskStage(new ReleaseTestingService(f.repository), task.id, { progress: "install-running", progressStatus: "completed" });
  await f.advance(task.id);
  return { ...f, task };
}

test("task report history includes empty and deleted-only histories and shares the report version projection", async () => {
  const f = await fixture();
  const path = `/api/v1/test-reports/workspace/history?candidateId=${f.task.id}`;
  try {
    assert.deepEqual(await f.json<ReportVersionEntry[]>(path), []);
    await f.json("/api/v1/test-reports/workspace/history", "GET", undefined, "root", 400);
    await f.json("/api/v1/test-reports/workspace/history?candidateId=missing-task", "GET", undefined, "root", 404);
    const report = await f.generate(f.task.id);
    await f.submit(report.id);
    await f.json(`/api/v1/test-reports/${report.id}/return`, "POST", { reason: "补充执行证据", expectedReviewRevision: 1 });
    const history = await f.json<ReportVersionEntry[]>(path);
    assert.deepEqual(history, await f.json(`/api/v1/test-reports/${report.id}/versions`));
    assert.equal(history[0]?.returnReview?.reason, "补充执行证据");
    assert.deepEqual(history[0]?.workflowHistory?.map(event => event.action), ["submitted", "returned"]);
    const returned = await f.json<TestReport>(`/api/v1/test-reports/${report.id}`);
    await f.raw(`/api/v1/test-reports/${report.id}`, "DELETE", { expectedVersion: reportDeletionVersion(returned) });
    const deleted = await f.json<ReportVersionEntry[]>(path);
    assert.equal(deleted.length, 1);
    assert.ok(deleted[0]?.deletedAt);
    assert.equal(reportLifecycle(deleted[0]!).availability, "deleted");
  } finally { await f.close(); }
});

test("returned reports retain frozen content, require a new version and leave other platform scopes untouched", async () => {
  const f = await fixture();
  try {
    const first = await f.generate(f.task.id, 201, "root", ["home-android"]);
    const ios = await f.generate(f.task.id, 201, "root", ["home-ios"]);
    (await f.submit(ios.id), await f.sign(ios.id, "root"));
    await f.submit(first.id);
    const returned = await f.json<TestReport>(`/api/v1/test-reports/${first.id}/return`, "POST", { reason: "补充弱网恢复证据与兼容性结果", expectedReviewRevision: 1 });
    assert.equal(returned.approvalState, "returned");
    assert.equal(returned.returnReview?.userId, "root");
    assert.equal(returned.reviewRevision, 2);
    assert.deepEqual(returned.model, first.model);
    assert.equal(returned.fingerprint, first.fingerprint);
    const drafts = await f.json<TestReportList>("/api/v1/test-reports/list?approval=draft&pageSize=1");
    assert.equal(drafts.total, 1);
    assert.deepEqual(drafts.items.map(item => item.id), [first.id], "draft filter includes returned originals, excluding signed reports");
    assert.equal(reportLifecycle(drafts.items[0]!).label, "草稿");
    assert.equal(returned.actions?.edit, false, "draft presentation cannot unlock a returned original");
    assert.equal(returned.actions?.submit, false);
    assert.equal(returned.actions?.revise, true);
    await f.sign(first.id, "root", 400);
    assert.equal((await f.read(f.task.id)).targetProgress!["home-android"]!.releaseState, "report-preparation");
    assert.equal((await f.read(f.task.id)).targetProgress!["home-ios"]!.releaseState, "pending-release");
    const [next, repeated] = await Promise.all([f.generate(f.task.id, 201, "root", ["home-android"]), f.generate(f.task.id, 201, "root", ["home-android"])]);
    assert.equal(next.id, repeated.id, "concurrent requests reuse the newly generated valid snapshot");
    assert.notEqual(next.id, first.id, "a returned snapshot is never revived even if the source did not change");
    const allDrafts = await f.json<TestReportList>("/api/v1/test-reports/list?approval=draft&versions=all&pageSize=1&page=2");
    assert.equal(allDrafts.total, 2);
    assert.deepEqual(allDrafts.items.map(item => item.id), [first.id], "draft pagination counts returned and unsubmitted versions together");
    assert.equal(next.version, 3);
    assert.deepEqual(next.supersedesReportIds, [first.id]);
    assert.equal(next.returnReview, undefined);
    const old = await f.json<TestReport>(`/api/v1/test-reports/${first.id}`);
    assert.equal(old.latestReportId, next.id);
    assert.deepEqual(old.returnReview, returned.returnReview);
    const versions = await f.json<ReportVersionEntry[]>(`/api/v1/test-reports/${next.id}/versions`);
    assert.deepEqual(versions.map(version => version.version), [3, 2, 1]);
    assert.equal(versions[2]!.returnReview?.reason, "补充弱网恢复证据与兼容性结果");
    assert.equal(versions[1]!.approvalState, "signed");
    assert.equal(versions[2]!.isCurrent, false);
    assert.equal(versions[0]!.isCurrent, true);
    assert.equal(reportLifecycle(versions[2]!).label, "草稿");
    assert.equal(reportLifecycle(versions[2]!).context, "已替换");
    assert.equal(reportLifecycle(versions[0]!).context, "当前版本 · 重新生成");
    assert.equal(versions[2]!.latestReportId, next.id);
    assert.match(renderReportStateRailContent(old), /草稿[\s\S]*打开新版/);
    assert.match(renderReportApproval(old), /草稿[\s\S]*退回原因[\s\S]*补充弱网恢复证据[\s\S]*已生成新版/);
    assert.doesNotMatch(renderReportApproval(old), /待主责修订/);
    const list = await f.json<{ items: Array<{ id: string; approvalState: string }> }>("/api/v1/test-reports/list?versions=all&approval=returned");
    assert.deepEqual(list.items.map(item => item.id), [first.id]);
    const markdown = await (await f.raw(`/api/v1/test-reports/${first.id}/download?format=md`)).text();
    assert.match(markdown, /签发状态：草稿/); assert.match(markdown, /补充弱网恢复证据/);
    (await f.submit(next.id), await f.sign(next.id, "root"));
  } finally { await f.close(); }
});

test("report availability is consistent across the document, workspace, directory and version records", async () => {
  const f = await fixture();
  try {
    const first = await f.generate(f.task.id);
    const frozen = structuredClone(first.model);
    await f.update(f.task.id, { requirement: { source: "text", summary: "新增需求范围" } });
    const invalid = await f.json<TestReport>(`/api/v1/test-reports/${first.id}`);
    assert.equal(invalid.approvalState, "draft", "availability does not rewrite approval history");
    assert.equal(reportLifecycle(invalid).label, "草稿");
    assert.match(renderReportApproval(invalid), /内容已变化，请重新生成[\s\S]*任务共用内容/);
    assert.deepEqual(invalid.model, frozen);
    const workspace = await f.json<ReportTaskWorkspace>(`/api/v1/test-reports/workspace/data?candidateId=${f.task.id}`);
    assert.equal(reportLifecycle(workspace.reports[0]!).availability, "invalid");
    const list = await f.json<TestReportList>("/api/v1/test-reports/list");
    assert.equal(reportLifecycle(list.items[0]!).availability, "invalid");
    const versions = await f.json<ReportVersionEntry[]>(`/api/v1/test-reports/${first.id}/versions`);
    assert.equal(reportLifecycle(versions[0]!).availability, "invalid");
    assert.match(await (await f.raw(`/api/v1/test-reports/${first.id}/download?format=md`)).text(), /内容已变化，请重新生成/);
    const next = await f.generate(f.task.id);
    assert.equal(reportLifecycle(next).context, "当前版本 · 重新生成");
    assert.equal(reportLifecycle(next).label, "草稿");
    const replaced = await f.json<TestReport>(`/api/v1/test-reports/${first.id}`);
    assert.equal(reportLifecycle(replaced).context, "已替换");
    assert.equal(replaced.latestReportId, next.id);
    await f.raw(`/api/v1/test-reports/${next.id}`, "DELETE", { expectedVersion: reportDeletionVersion(next) });
    const afterDeletion = await f.json<ReportVersionEntry[]>(`/api/v1/test-reports/${first.id}/versions`);
    assert.equal(reportLifecycle(afterDeletion[0]!).availability, "deleted");
    assert.equal(reportLifecycle(afterDeletion[1]!).availability, "invalid", "deleting the replacement cannot revive the old snapshot or offer a missing link");
    assert.equal(afterDeletion[1]!.latestReportId, undefined);
    assert.deepEqual((await f.reports.findReport(first.id))!.model, frozen);
  } finally { await f.close(); }
});

test("returning reports requires permission, a reason, a current revision and an unsigned current snapshot", async () => {
  const f = await fixture();
  try {
    const report = await f.generate(f.task.id);
    const path = `/api/v1/test-reports/${report.id}/return`;
    assert.equal((await f.raw(path, "POST", { reason: "需修订", expectedReviewRevision: 1 }, "member")).status, 403);
    for (const body of [{ reason: " ", expectedReviewRevision: 1 }, { reason: "x".repeat(2001), expectedReviewRevision: 1 }, { reason: "需修订" }, { reason: "需修订", expectedReviewRevision: 9 }]) {
      assert.equal((await f.raw(path, "POST", body)).status, 400);
    }
    await f.submit(report.id);
    const competing = await Promise.all([f.raw(path, "POST", { reason: "需修订", expectedReviewRevision: 1 }), f.raw(`/api/v1/test-reports/${report.id}/sign`, "POST", { expectedReviewRevision: 1 })]);
    assert.deepEqual(competing.map(value => value.status).sort(), [200, 400]);
    const saved = await f.json<TestReport>(`/api/v1/test-reports/${report.id}`);
    assert.equal((await f.raw(path, "POST", { reason: "另一个决定", expectedReviewRevision: saved.reviewRevision })).status, 400);
    if (saved.approvalState === "returned") {
      const next = await f.generate(f.task.id);
      assert.equal((await f.raw(path, "POST", { reason: "过期窗口", expectedReviewRevision: 1 })).status, 400);
      assert.equal((await f.raw(`/api/v1/test-reports/${next.id}/versions`, "GET", undefined, "member")).status, 200);
    }
    assert.equal((await f.raw("/api/v1/test-reports/missing-report/return", "POST", { reason: "需修订", expectedReviewRevision: 1 })).status, 404);
    assert.equal((await f.raw("/api/v1/test-reports/missing-report/versions")).status, 404);
  } finally { await f.close(); }
});
