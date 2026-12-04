import assert from "node:assert/strict";
import test from "node:test";
import { flowActor, releaseFlowHttp } from "../helpers/release-flow-http.js";
import { prepareTaskStage } from "../helpers/release-testing-fixture.js";
import { ReleaseTestingService } from "../../src/release-testing/service.js";
import { TestReportService } from "../../src/test-reports/service.js";
import { editableReportContent } from "../../src/test-reports/content.js";
import type { TestReport, TestReportList } from "../../src/test-reports/types.js";

async function fixture() {
  const f = await releaseFlowHttp([{ id: 1001, product: 18, title: "本期无关缺陷", priority: 2, status: "active", resolution: "", owner: "开发", openedAt: Date.now() }]);
  const task = await f.create();
  await prepareTaskStage(new ReleaseTestingService(f.repository), task.id, { progress: "release-flow" });
  const report = await f.generate(task.id);
  return { ...f, task, report, service: new TestReportService(f.reports, f.repository) };
}

test("owner applies before signing; administrators cannot modify, generate, sign or return an unsubmitted report", async () => {
  const f = await fixture();
  try {
    assert.equal(f.report.approvalState, "draft");
    assert.equal((await f.read(f.task.id)).releaseState, "report-preparation");
    assert.equal(f.report.actions?.submit, true);
    for (const actor of ["admin", "root2", "member"]) {
      await f.generate(f.task.id, 403, actor);
      await f.submit(f.report.id, actor, 403);
      assert.equal((await f.raw(`/api/v1/test-reports/${f.report.id}/content`, "PATCH", { ...editableReportContent(f.report), expectedRevision: 0 }, actor)).status, 403);
    }
    await f.sign(f.report.id, "admin", 400);
    assert.equal((await f.raw(`/api/v1/test-reports/${f.report.id}/return`, "POST", { reason: "未确认", expectedReviewRevision: 0 }, "admin")).status, 400);
    assert.equal((await f.json<TestReportList>("/api/v1/test-reports/list?approval=pending-signature")).total, 0);
    const submitted = await f.submit(f.report.id);
    assert.equal(submitted.approvalState, "pending-signature");
    assert.equal(submitted.application?.fingerprint, f.report.fingerprint);
    assert.deepEqual(submitted.application?.targetIds, f.report.targetIds);
    assert.equal(submitted.actions?.edit, false);
    assert.equal((await f.json<TestReportList>("/api/v1/test-reports/list?approval=pending-signature")).total, 1);
    await f.generate(f.task.id, 400);
    await assert.rejects(f.service.updateContent(f.report.id, { ...editableReportContent(f.report), expectedRevision: 1 }, flowActor()), /草稿/);
    const signed = await f.sign(f.report.id, "admin");
    assert.equal(signed.signatures?.length, 1);
    assert.deepEqual(signed.workflowHistory?.map(event => event.action), ["submitted", "signed"]);
    assert.equal((await f.read(f.task.id)).releaseState, "pending-release");
    await f.advance(f.task.id);
    assert.equal((await f.read(f.task.id)).releaseState, "launched");
  } finally { await f.close(); }
});

test("withdrawal rejects stale administrator windows; returned reports are revised in place", async () => {
  const f = await fixture();
  try {
    const edited = await f.service.updateContent(f.report.id, { ...editableReportContent(f.report), conclusion: "人工确认结论", bugIds: [], expectedRevision: 0 }, flowActor());
    const first = await f.submit(edited.id);
    const withdrawn = await f.service.changeApplication(first.id, "withdraw", first.reviewRevision!, flowActor());
    assert.equal(withdrawn.approvalState, "draft"); assert.equal(withdrawn.actions?.edit, true);
    await assert.rejects(f.service.sign(first.id, flowActor("admin"), first.reviewRevision), /已申请/);
    await assert.rejects(f.service.returnForRevision(first.id, "旧窗口", first.reviewRevision!, flowActor("admin")), /已申请/);
    const second = await f.submit(first.id);
    assert.notEqual(second.application?.id, first.application?.id);
    await assert.rejects(f.service.sign(first.id, flowActor("admin"), first.reviewRevision), /内容或状态已变化/);
    const returned = await f.service.returnForRevision(second.id, "补充弱网验证结果", second.reviewRevision!, flowActor("admin"));
    assert.equal(returned.approvalState, "returned");
    const revisions = await Promise.allSettled([f.service.revise(returned.id, returned.reviewRevision!, flowActor()), f.service.revise(returned.id, returned.reviewRevision!, flowActor())]);
    assert.equal(revisions.filter(result => result.status === "fulfilled").length, 1);
    const revised = revisions.find(result => result.status === "fulfilled")!.value;
    assert.equal(revised.id, returned.id); assert.equal(revised.revisedFromId, undefined); assert.equal(revised.approvalState, "draft");
    assert.equal(revised.model.conclusion.reviewText, "人工确认结论"); assert.deepEqual(revised.model.bugs, []);
    assert.ok(revised.model.document.generatedAt > returned.model.document.generatedAt);
    const revisedModelAtReturn = structuredClone(revised.model); revisedModelAtReturn.document.generatedAt = returned.model.document.generatedAt;
    assert.deepEqual(revisedModelAtReturn, returned.model);
    assert.equal((await f.service.getReport(returned.id)).approvalState, "draft");
    await f.submit(revised.id); await f.sign(revised.id, "admin");
  } finally { await f.close(); }
});

test("application updates roll back atomically and concurrent withdrawal and signature have one winner", async () => {
  const f = await fixture();
  try {
    const save = f.reports.saveReport.bind(f.reports);
    f.reports.saveReport = async () => { throw new Error("storage offline"); };
    await assert.rejects(f.service.changeApplication(f.report.id, "submit", 0, flowActor()), /storage offline/);
    f.reports.saveReport = save;
    assert.equal((await f.read(f.task.id)).releaseState, "report-preparation");
    assert.equal((await f.service.getReport(f.report.id)).approvalState, "draft");
    const report = await f.submit(f.report.id);
    const outcomes = await Promise.allSettled([f.service.changeApplication(report.id, "withdraw", report.reviewRevision!, flowActor()), f.service.sign(report.id, flowActor("admin"), report.reviewRevision)]);
    assert.equal(outcomes.filter(result => result.status === "fulfilled").length, 1);
    const saved = await f.service.getReport(report.id);
    assert.equal((await f.read(f.task.id)).releaseState, saved.approvalState === "signed" ? "pending-release" : "report-preparation");
  } finally { await f.close(); }
});

test("source changes expire the application queue and reassigning the owner revokes content authority", async () => {
  const f = await fixture();
  try {
    await f.submit(f.report.id);
    await f.update(f.task.id, { title: "已变化的需求" });
    assert.equal((await f.json<TestReportList>("/api/v1/test-reports/list?approval=pending-signature")).total, 0);
    assert.equal((await f.read(f.task.id)).releaseState, "report-preparation");
    await f.sign(f.report.id, "admin", 400);
    const expired = await f.service.getReport(f.report.id);
    await f.service.changeApplication(expired.id, "withdraw", expired.reviewRevision!, flowActor());
    assert.ok((await f.service.getReport(expired.id)).invalidReason);
    const fresh = await f.generate(f.task.id);
    const personnel = await f.repository.listPersonnel(); personnel[0]!.enabled = false; await f.repository.savePersonnel(personnel);
    await f.submit(fresh.id, "root", 403);
    assert.equal((await f.service.getReport(fresh.id, flowActor())).actions?.edit, false);
    assert.equal((await f.raw(`/api/v1/test-reports/${fresh.id}/bugs/1001/review`, "PUT", {})).status, 404);
  } finally { await f.close(); }
});
