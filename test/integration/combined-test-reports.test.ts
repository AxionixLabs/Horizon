import assert from "node:assert/strict";
import test from "node:test";
import { flowActor, releaseFlowHttp } from "../helpers/release-flow-http.js";
import { prepareTaskStage } from "../helpers/release-testing-fixture.js";
import { ReleaseTestingService } from "../../src/release-testing/service.js";
import { TestReportService } from "../../src/test-reports/service.js";
import { editableReportContent } from "../../src/test-reports/content.js";
import { reportDeletionVersion } from "../../src/test-reports/report-list.js";
import type { ReportInbox, ReportTaskWorkspace, TestReport } from "../../src/test-reports/types.js";
import { renderTestReportMarkdown, renderTestReportPage } from "../../src/test-reports/page.js";
import { renderRelatedRequirements } from "../../src/test-reports/workspace-view.js";
import { groupReportCompatibility } from "../../src/test-reports/compatibility.js";

type Fixture = Awaited<ReturnType<typeof releaseFlowHttp>>;
async function ready(f: Fixture, title: string, targets = ["home-android"]) {
  const task = await f.create(targets, title);
  await prepareTaskStage(new ReleaseTestingService(f.repository), task.id, { progress: "release-flow" });
  return task;
}
function combinedBody(a: string, b: string) {
  return { candidateId: a, targetIds: ["home-android"], scopes: [
    { candidateId: a, targetIds: ["home-android"] }, { candidateId: b, targetIds: ["home-android"] },
  ] };
}
const reportPath = (id: string) => `/api/v1/test-reports/${id}`;

test("completed requirements share one frozen report, deduplicate compatibility and remain visible from every task", async () => {
  const f = await releaseFlowHttp();
  try {
    const a = await ready(f, "连接优化"), b = await ready(f, "设置调整", ["home-android", "home-ios"]), c = await f.create(["home-ios"], "未完成需求");
    await f.update(a.id, { requirement: { source: "text", summary: "需求 A 正文" }, submissions: { "home-android": { version: "1.8.0" } } });
    await f.update(b.id, { requirement: { source: "text", summary: "需求 B 正文" }, submissions: { "home-android": { version: "1.8.1" } } });
    const pending = await f.read(b.id); pending.targetProgress!["home-ios"]!.currentProgress = "install-running";
    pending.targetProgress!["home-ios"]!.releaseState = undefined; await f.repository.saveCandidate(pending);
    const matrix = await f.repository.listCompatibilityMatrix(), system = matrix.find(item => item.targetPlatforms.includes("android") && item.versions.length)!;
    for (const task of [a, b]) {
      const member = await f.read(task.id); member.testing = { "home-android": { compatibilityVersionIds: [system.versions[0]!.id] } };
      await f.repository.saveCandidate(member);
    }
    const workspace = await f.json<ReportTaskWorkspace>(`/api/v1/test-reports/workspace/data?candidateId=${a.id}`);
    assert.equal(workspace.relatedTasks?.find(task => task.candidateId === b.id)?.targets.find(target => target.id === "home-ios")?.ready, false);
    assert.equal(workspace.relatedTasks?.find(task => task.candidateId === c.id)?.targets.some(target => target.ready), false);
    assert.equal(workspace.relatedTasks?.some(task => task.candidateId === a.id), false, "entry task never appears in related choices");
    assert.equal(new Set(workspace.relatedTasks?.map(task => task.candidateId)).size, workspace.relatedTasks?.length);
    const option = workspace.relatedTasks!.find(task => task.candidateId === b.id)!;
    const noisy = { ...option, targets: [...option.targets, option.targets[0]!] };
    const optionsHtml = renderRelatedRequirements({ ...workspace, relatedTasks: [noisy, noisy, { ...noisy, candidateId: a.id }] });
    assert.equal((optionsHtml.match(/<tr>/g) ?? []).length, 3, "one header, entry and one related requirement despite repeated source options");
    assert.equal((optionsHtml.match(/name="requirement"/g) ?? []).length, 2, "one checkbox per requirement");
    assert.equal((optionsHtml.match(/name="related-target"/g) ?? []).length, 0, "platforms are read-only within each requirement");
    const sameTitle = renderRelatedRequirements({ ...workspace, relatedTasks: [option, { ...option, candidateId: c.id }] });
    assert.equal((sameTitle.match(/<tr>/g) ?? []).length, 4, "different task identities are retained even if titles match");
    assert.ok(sameTitle.includes("rw-task-reference"));
    const report = await f.json<TestReport>("/api/v1/test-reports", "POST", combinedBody(a.id, b.id), "root", 201);
    assert.equal(report.scopes?.length, 2); assert.equal(report.model.requirements?.length, 2);
    assert.equal(report.model.platformResults.length, 2, "identical target IDs retain both requirement results");
    assert.deepEqual(report.targetIds, ["home-android"]);
    assert.equal(groupReportCompatibility(report.model)[0]?.systems.length, 1);
    assert.equal(groupReportCompatibility(report.model)[0]?.systems[0]?.taskTitles?.length, 2);
    assert.ok(report.model.dataQualityWarnings.some(warning => warning.includes("不同提测版本")));
    const markdown = renderTestReportMarkdown(report), html = renderTestReportPage(report);
    for (const text of ["连接优化", "设置调整", "1.8.0", "1.8.1", "需求 A 正文", "需求 B 正文"]) { assert.ok(markdown.includes(text)); assert.ok(html.includes(text)); }
    assert.ok(html.includes(`/management?task=${b.id}#tasks`));
    assert.ok(markdown.includes("覆盖需求"));
    for (const id of [a.id, b.id]) {
      assert.equal((await f.json<TestReport>(`/api/v1/test-reports?candidateId=${id}`)).id, report.id);
      assert.equal((await f.json<ReportTaskWorkspace>(`/api/v1/test-reports/workspace/data?candidateId=${id}`)).reports[0]?.id, report.id);
      assert.equal((await f.raw(`/api/v1/test-reports/workspace?candidateId=${id}&report=${report.id}`)).status, 200);
    }
    assert.equal((await f.raw(`/api/v1/test-reports/workspace?candidateId=${c.id}&report=${report.id}`)).status, 404);
    const repeated = await Promise.all([1, 2].map(() => f.json<TestReport>("/api/v1/test-reports", "POST", combinedBody(a.id, b.id), "root", 201)));
    assert.ok(repeated.every(item => item.id === report.id));
    await f.submit(report.id);
    const inbox = await f.json<ReportInbox>("/api/v1/test-reports/inbox", "GET", undefined, "admin");
    assert.equal(inbox.items.length, 1); assert.deepEqual(new Set(inbox.items[0]?.candidateIds), new Set([a.id, b.id]));
    await f.sign(report.id, "admin");
    for (const id of [a.id, b.id]) assert.equal((await f.read(id)).targetProgress?.["home-android"]?.releaseReportId, report.id);
    assert.equal((await f.read(b.id)).targetProgress?.["home-ios"]?.currentProgress, "install-running");
    await f.advance(a.id, 200, "admin", "home-android");
    await f.update(b.id, { requirement: { source: "text", summary: "变更 B" } });
    assert.equal((await f.read(a.id)).targetProgress?.["home-android"]?.releaseState, "launched");
    assert.equal((await f.read(b.id)).targetProgress?.["home-android"]?.releaseState, "report-preparation");
    assert.ok((await f.json<TestReport>(reportPath(report.id))).invalidReason?.includes("设置调整"));
  } finally { await f.close(); }
});

test("the coordinator applies for all requirements without owner confirmations and retains each owner in the report", async () => {
  const peer = { ...flowActor("member"), id: "peer", username: "peer", personnelUserId: "peer-user" };
  const f = await releaseFlowHttp([], { peer });
  try {
    const a = await ready(f, "需求 A"), b = await ready(f, "需求 B");
    await f.repository.savePersonnel([...(await f.repository.listPersonnel()), { id: "peer-person", name: "主责乙", userId: "peer-user", enabled: true, createdAt: a.createdAt, updatedAt: a.updatedAt }]);
    await f.update(b.id, { assignees: { ownerId: "peer-person", supportIds: [], relatedIds: [] } });
    let report = await f.json<TestReport>("/api/v1/test-reports", "POST", combinedBody(a.id, b.id), "root", 201);
    assert.equal(report.actions?.submit, true);
    assert.equal(report.model.requirements?.find(item => item.candidateId === b.id)?.owner, "主责乙");
    assert.match(renderTestReportPage(report), /主责乙/);
    assert.match(renderTestReportMarkdown(report), /主责乙/);
    assert.doesNotMatch(renderTestReportPage(report), /主责确认|确认本人需求/);
    await f.submit(report.id, "peer", 403);
    assert.equal((await f.raw(`${reportPath(report.id)}/content`, "PATCH", { ...editableReportContent(report), expectedRevision: 0 }, "peer")).status, 403);
    report = await f.json<TestReport>(`${reportPath(report.id)}/content`, "PATCH", { ...editableReportContent(report), conclusion: "更新共同测试结论", expectedRevision: report.reviewRevision });
    assert.equal(report.actions?.submit, true, "editing does not add another owner's approval step");
    // Existing JSON snapshots can still carry the retired confirmation projection.
    const legacyDraft = { ...report, ownerConfirmations: [], confirmationStatus: [{ candidateId: b.id, confirmed: false }], submissionBlockedReason: "待主责确认" };
    await f.reports.saveReport(legacyDraft);
    const restored = await f.json<TestReport>(reportPath(report.id));
    assert.equal(restored.actions?.submit, true);
    assert.equal(restored.fingerprint, report.fingerprint);
    for (const field of ["ownerConfirmations", "confirmationStatus", "submissionBlockedReason"]) assert.equal(field in restored, false);
    assert.equal((await f.raw(`${reportPath(report.id)}/confirm`, "POST", { expectedRevision: report.reviewRevision }, "peer")).status, 404);
    report = await f.submit(report.id);
    assert.equal(report.application?.scopes?.length, 2);
    for (const id of [a.id, b.id]) assert.equal((await f.read(id)).releaseState, "pending-signature");
    const legacyPending = { ...report, ownerConfirmations: [], confirmationStatus: [{ candidateId: b.id, confirmed: false }], submissionBlockedReason: "待主责确认" };
    await f.reports.saveReport(legacyPending);
    const reviewable = await f.json<TestReport>(reportPath(report.id), "GET", undefined, "admin");
    assert.equal(reviewable.actions?.sign, true, "old pending reports no longer require per-owner confirmations");
    assert.equal(reviewable.invalidReason, undefined);
    report = await f.json<TestReport>(`${reportPath(report.id)}/return`, "POST", { reason: "补充说明", expectedReviewRevision: report.reviewRevision }, "admin");
    for (const id of [a.id, b.id]) assert.equal((await f.read(id)).releaseState, "report-preparation");
    const revised = await f.json<TestReport>(`${reportPath(report.id)}/revise`, "POST", { expectedRevision: report.reviewRevision });
    assert.equal(revised.scopes?.length, 2); assert.equal(revised.model.conclusion.reviewText, "更新共同测试结论");
    assert.equal("ownerConfirmations" in revised, false); assert.equal(revised.actions?.submit, true);
    assert.equal((await f.json<TestReport>(`/api/v1/test-reports?candidateId=${b.id}`)).id, revised.id);
    await f.submit(revised.id);
    const signed = await f.sign(revised.id, "admin");
    assert.equal(signed.signatures?.length, 1);
    for (const id of [a.id, b.id]) assert.equal((await f.read(id)).releaseState, "pending-release");
  } finally { await f.close(); }
});

test("invalid scopes, foreign projects, missing owners and occupied platforms cannot be silently included", async () => {
  const f = await releaseFlowHttp();
  try {
    const a = await ready(f, "需求 A"), b = await ready(f, "需求 B");
    const body = combinedBody(a.id, b.id);
    for (const scopes of [[], [...body.scopes, body.scopes[0]], [{ candidateId: a.id, targetIds: ["home-android", "home-android"] }], [{ candidateId: a.id, targetIds: [] }], [{ candidateId: b.id, targetIds: ["home-android"] }], [body.scopes[0], { candidateId: b.id, targetIds: ["home-ios"] }]]) {
      assert.equal((await f.raw("/api/v1/test-reports", "POST", { ...body, scopes })).status, 400);
    }
    assert.equal((await f.raw("/api/v1/test-reports", "POST", body, "admin")).status, 403);
    const original = await f.read(b.id);
    for (const patch of [{ projectId: "foreign-project" }, { archivedAt: new Date().toISOString() }, { assignees: undefined }]) {
      await f.repository.saveCandidate({ ...original, ...patch });
      assert.equal((await f.raw("/api/v1/test-reports", "POST", body)).status, 400);
    }
    await f.repository.saveCandidate(original);
    const occupied = await f.generate(b.id); await f.submit(occupied.id);
    assert.equal((await f.raw("/api/v1/test-reports", "POST", body)).status, 400);
    assert.equal((await f.reports.listTaskReportRecords(a.id)).length, 0);
  } finally { await f.close(); }
});

test("multi-task submit and sign roll back every task on a late persistence failure", async () => {
  const f = await releaseFlowHttp();
  try {
    const a = await ready(f, "需求 A"), b = await ready(f, "需求 B");
    const report = await f.json<TestReport>("/api/v1/test-reports", "POST", combinedBody(a.id, b.id), "root", 201);
    const last = report.scopes!.at(-1)!.candidateId, save = f.repository.saveCandidate.bind(f.repository);
    let failState = "pending-signature";
    f.repository.saveCandidate = async task => { if (task.id === last && task.releaseState === failState) throw new Error("injected failure"); await save(task); };
    assert.equal((await f.raw(`${reportPath(report.id)}/submit`, "POST", { expectedRevision: 0 })).status, 500);
    for (const id of [a.id, b.id]) assert.equal((await f.read(id)).releaseState, "report-preparation");
    assert.equal((await f.reports.findReport(report.id))?.approvalState, "draft");
    failState = "pending-release";
    const pending = await f.submit(report.id);
    assert.equal((await f.raw(`${reportPath(report.id)}/sign`, "POST", { expectedReviewRevision: pending.reviewRevision }, "admin")).status, 500);
    for (const id of [a.id, b.id]) assert.equal((await f.read(id)).releaseState, "pending-signature");
    assert.equal((await f.reports.findReport(report.id))?.approvalState, "pending-signature");
    failState = ""; await f.sign(report.id, "admin");
    for (const id of [a.id, b.id]) assert.equal((await f.read(id)).releaseState, "pending-release");
  } finally { await f.close(); }
});

test("overlap and deletion use requirement-platform pairs and never revive older shared snapshots", async () => {
  const f = await releaseFlowHttp();
  try {
    const a = await ready(f, "需求 A"), b = await ready(f, "需求 B"), c = await ready(f, "需求 C");
    const unrelated = await f.generate(c.id);
    const combined = await f.json<TestReport>("/api/v1/test-reports", "POST", combinedBody(a.id, b.id), "root", 201);
    assert.equal((await f.json<TestReport>(reportPath(unrelated.id))).invalidReason, undefined, "same platform on another task is disjoint");
    const next = await f.generate(b.id);
    assert.equal((await f.json<TestReport>(reportPath(combined.id))).latestReportId, next.id);
    const history = await f.json<ReportTaskWorkspace>(`/api/v1/test-reports/workspace/data?candidateId=${a.id}`);
    assert.equal(history.reports.find(item => item.id === combined.id)?.isCurrent, false);
    assert.equal((await f.raw(reportPath(next.id), "DELETE", { expectedVersion: reportDeletionVersion(next) })).status, 204);
    assert.ok((await f.json<TestReport>(reportPath(combined.id))).invalidReason?.includes("最新报告已删除"));
    const fresh = await f.json<TestReport>("/api/v1/test-reports", "POST", combinedBody(a.id, b.id), "root", 201);
    await f.submit(fresh.id);
    const signed = await f.sign(fresh.id, "admin");
    assert.equal((await f.raw(reportPath(signed.id), "DELETE", { expectedVersion: reportDeletionVersion(signed) })).status, 204);
    for (const id of [a.id, b.id]) { assert.equal((await f.read(id)).releaseState, "report-preparation"); assert.equal(await f.reports.findLatestReport(id), undefined); }
  } finally { await f.close(); }
});

test("source changes and deleted members invalidate shared applications while withdrawal releases surviving members", async () => {
  const f = await releaseFlowHttp();
  try {
    const a = await ready(f, "需求 A"), b = await ready(f, "需求 B");
    let report = await f.json<TestReport>("/api/v1/test-reports", "POST", combinedBody(a.id, b.id), "root", 201);
    report = await f.submit(report.id);
    await f.update(b.id, { requirement: { source: "text", summary: "来源变化" } });
    await f.sign(report.id, "admin", 400);
    const expired = await f.json<TestReport>(reportPath(report.id)); assert.ok(expired.invalidReason?.includes("需求 B"));
    assert.equal((await f.json<ReportInbox>("/api/v1/test-reports/inbox", "GET", undefined, "admin")).items.filter(item => item.canSign).length, 0);
    await f.repository.deleteCandidate(b.id);
    const service = new TestReportService(f.reports, f.repository);
    const withdrawn = await service.changeApplication(report.id, "withdraw", report.reviewRevision!, flowActor());
    assert.ok(withdrawn.invalidReason); assert.equal((await f.read(a.id)).releaseState, "report-preparation");
  } finally { await f.close(); }
});
