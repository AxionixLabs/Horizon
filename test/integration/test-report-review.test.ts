import assert from "node:assert/strict";
import test from "node:test";
import { flowActor, releaseFlowHttp } from "../helpers/release-flow-http.js";
import { prepareTaskStage } from "../helpers/release-testing-fixture.js";
import { ReleaseTestingService } from "../../src/release-testing/service.js";
import { TestReportService } from "../../src/test-reports/service.js";
import { renderTestReportMarkdown, renderTestReportPage } from "../../src/test-reports/page.js";
import type { TestReport } from "../../src/test-reports/types.js";

const reviewBugs = [{ id: 1001, product: 18, title: "弱网恢复后灯效显示延迟", priority: 2, severity: 2, status: "active" as const, resolution: "", owner: "开发一", openedAt: Date.parse("2026-11-18T10:00:00+08:00") }];
async function fixture() {
  const f = await releaseFlowHttp(reviewBugs);
  const task = await f.create();
  await prepareTaskStage(new ReleaseTestingService(f.repository), task.id, { progress: "install-running", progressStatus: "completed" });
  await f.advance(task.id);
  const report = await f.generate(task.id);
  const service = new TestReportService(f.reports, f.repository);
  return { ...f, service, task, report, review: (body: unknown, status = 200, actor = "admin", bug = 1001) => f.json<TestReport>(`/api/v1/test-reports/${report.id}/bugs/${bug}/review`, "PUT", body, actor, status) };
}

test("BUG assessment persists separately, invalidates one signature atomically, then requires a fresh signature before launch", async () => {
  const f = await fixture();
  try {
    const input = { decision: "not-fixing", reason: "非主链路，下版优化 <script>alert(1)</script>", expectedRevision: 0 };
    const reviewed = await f.review(input);
    assert.equal(reviewed.reviewRevision, 1);
    assert.equal(reviewed.bugReviews?.[0]?.displayName, "admin");
    assert.deepEqual(reviewed.model, f.report.model);
    assert.equal(reviewed.fingerprint, f.report.fingerprint);
    assert.equal(reviewed.model.bugs[0]?.status, "active");
    assert.equal((await f.generate(f.task.id)).id, f.report.id);
    assert.equal((await f.service.getReport(f.report.id)).bugReviews?.length, 1);
    assert.doesNotMatch(renderTestReportPage(reviewed), /报告评估|评估不解/);
    assert.doesNotMatch(renderTestReportPage(reviewed), /<script>alert/);
    assert.doesNotMatch(renderTestReportMarkdown(reviewed), /1001 · 评估不解/);
    await f.sign(f.report.id, "root", 400); // stale revision cannot sign the new assessment
    const signed = await f.service.sign(f.report.id, flowActor("root"), 1);
    assert.equal(signed.signatures?.length, 1);
    assert.equal(signed.signatures?.[0]?.reviewRevision, 1);
    const unchanged = await f.review({ ...input, expectedRevision: 1 });
    assert.equal(unchanged.approvalState, "signed");
    await f.review({ ...input, reason: "调整原因", expectedRevision: 1 }, 400);
    // Simulate the second persistence write failing: task and approval roll back together.
    const save = f.reports.saveReport.bind(f.reports);
    f.reports.saveReport = async () => { throw new Error("storage offline"); };
    await f.review({ ...input, reason: "调整原因", expectedRevision: 1, invalidateSignature: true }, 500);
    f.reports.saveReport = save;
    assert.equal((await f.read(f.task.id)).releaseState, "pending-release");
    assert.equal((await f.service.getReport(f.report.id)).approvalState, "signed");
    const changed = await f.review({ ...input, reason: "调整原因", expectedRevision: 1, invalidateSignature: true });
    assert.equal(changed.approvalState, "pending-signature");
    assert.equal(changed.signatures?.length, 0);
    assert.equal(changed.signatureHistory?.[0]?.signatures[0]?.userId, "root");
    assert.equal(changed.reviewHistory?.length, 2);
    assert.equal((await f.read(f.task.id)).releaseState, "pending-signature");
    await f.advance(f.task.id, 400);
    const cleared = await f.review({ decision: "unreviewed", reason: "", expectedRevision: 2 });
    assert.equal(cleared.bugReviews?.length, 0);
    assert.equal(cleared.reviewRevision, 3);
    const noop = await f.review({ decision: "unreviewed", reason: "", expectedRevision: 3 });
    assert.equal(noop.reviewRevision, 3);
    await f.service.sign(f.report.id, flowActor("admin"), 3);
    await f.advance(f.task.id);
    assert.match((await f.service.getReport(f.report.id)).reviewBlockedReason!, /已上线/);
    await f.review({ ...input, expectedRevision: 3, invalidateSignature: true }, 400);
  } finally { await f.close(); }
});

test("assessment rejects unauthorized, invalid, missing and obsolete input; concurrent tabs cannot overwrite or sign unseen revisions", async () => {
  const f = await fixture();
  try {
    const body = { decision: "not-fixing", reason: "已确认风险", expectedRevision: 0 };
    await f.review(body, 403, "member");
    for (const input of [{ ...body, reason: " " }, { ...body, reason: "x".repeat(2001) }, { ...body, reason: 1 }, { ...body, decision: "closed" }, { ...body, expectedRevision: -1 }, { ...body, expectedRevision: 2 }, { ...body, expectedRevision: 0.5 }]) await f.review(input, 400);
    await f.review(body, 400, "admin", 9999);
    const result = await Promise.allSettled([f.service.reviewBug(f.report.id, 1001, { ...body, decision: "not-fixing" }, flowActor("admin")), f.service.reviewBug(f.report.id, 1001, { ...body, decision: "not-fixing", reason: "其他窗口的评估" }, flowActor("root"))]);
    assert.equal(result.filter(item => item.status === "fulfilled").length, 1);
    await assert.rejects(f.service.sign(f.report.id, flowActor("root"), 0), /内容或状态已变化/);
    await assert.rejects(f.service.reviewBug("missing-report", 1, { ...body, decision: "not-fixing" }, flowActor("root")), /not found/);
    await assert.rejects(f.service.reviewBug(f.report.id, 1, { ...body, decision: "not-fixing" }, flowActor("member")), /管理员/);
    await f.update(f.task.id, { title: "内容更新" });
    await f.review({ ...body, expectedRevision: 1 }, 400);
    const next = await f.generate(f.task.id);
    assert.notEqual(next.id, f.report.id);
    assert.deepEqual(next.bugReviews, []);
    await f.review({ ...body, expectedRevision: 1 }, 400);
    assert.equal((await f.service.getReport(f.report.id)).latestReportId, next.id);
    const badSign = await f.raw(`/api/v1/test-reports/${next.id}/sign`, "POST", {});
    assert.equal(badSign.status, 400);
  } finally { await f.close(); }
});

test("revoking an assessment keeps existing online platforms intact and races safely with the launch action", async () => {
  const f = await fixture();
  try {
    const candidate = await f.read(f.task.id);
    const first = candidate.linkedTargets[0]!;
    candidate.targetProgress![first]!.releaseState = "launched";
    candidate.targetProgress![first]!.progressStatus = "completed";
    await f.repository.saveCandidate(candidate);
    const report = await f.generate(f.task.id, 201, "root", candidate.linkedTargets.slice(1));
    await f.service.sign(report.id, flowActor("admin"));
    const input = { decision: "not-fixing" as const, reason: "允许遗留", expectedRevision: 0, invalidateSignature: true };
    await f.service.reviewBug(report.id, 1001, input, flowActor("root"));
    const reopened = await f.read(f.task.id);
    assert.equal(reopened.targetProgress![first]!.releaseState, "launched");
    assert.equal(reopened.releaseState, "pending-signature");
    for (const id of candidate.linkedTargets.slice(1)) assert.equal(reopened.targetProgress![id]!.releaseState, "pending-signature");
    await f.service.sign(report.id, flowActor("root"), 1);
    const current = await f.read(f.task.id);
    const responses = await Promise.all([
      f.raw(`/api/v1/management/tasks/${f.task.id}/advance`, "POST", { targetId: current.linkedTargets[1], expectedUpdatedAt: current.updatedAt }),
      f.raw(`/api/v1/test-reports/${report.id}/bugs/1001/review`, "PUT", { ...input, expectedRevision: 1, reason: "更新风险" }),
    ]);
    assert.equal(responses.filter(response => response.status === 200).length, 1);
    assert.ok(responses.every(response => [200, 400, 409].includes(response.status)));
    const saved = await f.read(f.task.id), latest = await f.service.getReport(report.id);
    assert.equal(saved.targetProgress![first]!.releaseState, "launched");
    assert.equal(latest.approvalState, saved.targetProgress![current.linkedTargets[1]!]!.releaseState === "launched" ? "signed" : "pending-signature");
  } finally { await f.close(); }
});
