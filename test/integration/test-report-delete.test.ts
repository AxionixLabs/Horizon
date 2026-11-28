import assert from "node:assert/strict";
import test from "node:test";
import { flowActor, releaseFlowHttp } from "../helpers/release-flow-http.js";
import { prepareTaskStage } from "../helpers/release-testing-fixture.js";
import { seedReportDirectory } from "../helpers/report-directory-fixture.js";
import { ReleaseTestingService } from "../../src/release-testing/service.js";
import { TestReportService } from "../../src/test-reports/service.js";
import { reportDeletionVersion } from "../../src/test-reports/report-list.js";
import { GROUP_PERMISSION_KEYS, hasPermission } from "../../src/security/types.js";
import type { TestReport, TestReportList } from "../../src/test-reports/types.js";

async function fixture() {
  const f = await releaseFlowHttp([{ id: 1001, product: 18, title: "待评估 BUG", priority: 2, status: "active", resolution: "", owner: "开发", openedAt: Date.now() }]);
  const task = await f.create();
  await prepareTaskStage(new ReleaseTestingService(f.repository), task.id, { progress: "install-running", progressStatus: "completed" });
  await f.advance(task.id);
  const report = await f.generate(task.id);
  const service = new TestReportService(f.reports, f.repository);
  const remove = (value: TestReport, actor = "root") => f.raw(`/api/v1/test-reports/${value.id}`, "DELETE", { expectedVersion: reportDeletionVersion(value) }, actor);
  return { ...f, task, report, service, remove };
}

test("only a real super administrator may delete; invalid and stale confirmations cannot delete unseen content", async () => {
  const f = await fixture();
  try {
    for (const actor of ["admin", "member"]) {
      assert.equal((await f.remove(f.report, actor)).status, 403);
      await assert.rejects(f.service.deleteReport(f.report.id, reportDeletionVersion(f.report), flowActor(actor)), /仅超级管理员/);
      assert.equal(hasPermission({ ...flowActor(actor), permissions: ["report:delete"] }, "report:delete"), false);
    }
    assert.equal(GROUP_PERMISSION_KEYS.includes("report:delete"), false);
    for (const expectedVersion of [undefined, 1, "", "f".repeat(63)]) {
      assert.equal((await f.raw(`/api/v1/test-reports/${f.report.id}`, "DELETE", { expectedVersion })).status, 400);
    }
    await f.submit(f.report.id);
    assert.equal((await f.remove(f.report)).status, 409);
    const reviewed = await f.service.getReport(f.report.id);
    await f.service.sign(f.report.id, flowActor("admin"), 1);
    assert.equal((await f.remove(reviewed)).status, 409);
    assert.equal((await f.service.getReport(f.report.id)).approvalState, "signed");
  } finally { await f.close(); }
});

test("deleting latest wipes content and links, never promotes history, and allows a new snapshot to be generated and launched", async () => {
  const f = await fixture();
  try {
    await f.update(f.task.id, { title: "更新后的任务" });
    const current = await f.generate(f.task.id);
    assert.equal((await f.remove(current)).status, 204);
    for (const suffix of ["", "/page", "/download?format=md"]) assert.equal((await f.raw(`/api/v1/test-reports/${current.id}${suffix}`)).status, 404);
    assert.equal((await f.remove(current)).status, 404);
    assert.equal(await f.reports.findLatestReport(f.task.id), undefined);
    assert.equal(await f.reports.findReportBySource(current.candidateId, current.ruleSetId, current.sourceFingerprint), undefined);
    assert.equal(await f.json(`/api/v1/test-reports?candidateId=${f.task.id}`), null);
    const latest = await f.json<TestReportList>("/api/v1/test-reports/list");
    assert.equal(latest.total, 0);
    const history = await f.json<TestReportList>("/api/v1/test-reports/list?versions=all");
    assert.equal(history.total, 1); assert.equal(history.items[0]?.isLatest, false);
    assert.match((await f.service.getReport(f.report.id)).signingBlockedReason!, /最新报告已删除/);
    assert.match((await f.service.getReport(f.report.id)).invalidReason!, /仅供查阅/);
    await f.sign(f.report.id, "root", 400);
    const fresh = await f.generate(f.task.id);
    assert.notEqual(fresh.id, current.id); assert.ok(fresh.generatedAt > current.generatedAt);
    assert.equal((await f.reports.findLatestReport(f.task.id))?.id, fresh.id);
    (await f.submit(fresh.id), await f.sign(fresh.id, "admin")); await f.advance(f.task.id);
    assert.equal((await f.read(f.task.id)).releaseState, "launched");
  } finally { await f.close(); }
});

test("deleting a signed latest report revokes only its unlaunched approval and rolls both writes back on failure", async () => {
  const f = await fixture();
  try {
    const task = await f.read(f.task.id), [online, previouslyApproved] = task.linkedTargets;
    task.targetProgress![online!]!.releaseState = "launched";
    task.targetProgress![online!]!.progressStatus = "completed";
    task.targetProgress![previouslyApproved!]!.releaseState = "pending-release";
    await f.repository.saveCandidate(task);
    const fresh = await f.generate(task.id, 201, "root", [task.linkedTargets[2]!]), signed = (await f.submit(fresh.id), await f.sign(fresh.id, "admin"));
    assert.deepEqual(signed.signedTargetIds, [task.linkedTargets[2]]);
    const before = await f.read(task.id), deleteReport = f.reports.deleteReport.bind(f.reports);
    f.reports.deleteReport = async () => { throw new Error("storage unavailable"); };
    assert.equal((await f.remove(signed)).status, 500);
    assert.deepEqual(await f.read(task.id), before);
    assert.equal((await f.reports.findReport(signed.id))?.approvalState, "signed");
    f.reports.deleteReport = deleteReport;
    assert.equal((await f.remove(signed)).status, 204);
    const after = await f.read(task.id);
    assert.equal(after.targetProgress![online!]!.releaseState, "launched");
    assert.equal(after.targetProgress![previouslyApproved!]!.releaseState, "pending-release");
    assert.equal(after.targetProgress![task.linkedTargets[2]!]!.releaseState, "report-preparation");
    assert.equal(after.releaseState, "report-preparation");
    await f.advance(task.id, 400);
    const replacement = await f.generate(task.id, 201, "root", [task.linkedTargets[2]!]); (await f.submit(replacement.id), await f.sign(replacement.id, "admin")); await f.advance(task.id);
    assert.equal((await f.read(task.id)).releaseState, "launched");
  } finally { await f.close(); }
});

test("historical and online deletions do not change tasks; orphaned snapshots may also be removed", async () => {
  const f = await fixture();
  try {
    await f.update(f.task.id, { title: "第二版" }); const current = await f.generate(f.task.id);
    const signed = (await f.submit(current.id), await f.sign(current.id, "admin")), before = await f.read(f.task.id);
    assert.equal((await f.remove(f.report)).status, 204);
    assert.deepEqual(await f.read(f.task.id), before);
    await f.advance(f.task.id); const online = await f.read(f.task.id);
    assert.equal((await f.remove(signed)).status, 204);
    assert.deepEqual(await f.read(f.task.id), online);
    const orphans = await seedReportDirectory(f.reports);
    assert.equal((await f.remove(orphans[0]!)).status, 204);
    assert.equal(await f.reports.findReport(orphans[0]!.id), undefined);
  } finally { await f.close(); }
});

test("delete races with signature and launch under the task lock without leaving an unsigned platform ready to launch", async () => {
  const f = await fixture();
  try {
    f.report = await f.submit(f.report.id);
    const results = await Promise.all([f.remove(f.report), f.raw(`/api/v1/test-reports/${f.report.id}/sign`, "POST", { expectedReviewRevision: 1 }, "admin")]);
    const statuses = results.map(result => result.status);
    assert.ok(statuses.includes(204) ? statuses[1] === 404 : statuses[0] === 409 && statuses[1] === 200);
    if (statuses[0] === 204) {
      assert.equal((await f.read(f.task.id)).releaseState, "report-preparation");
      const fresh = await f.generate(f.task.id); (await f.submit(fresh.id), await f.sign(fresh.id, "admin"));
    }
    const signed = (await f.reports.findLatestReport(f.task.id))!, task = await f.read(f.task.id);
    const [deletion, launch] = await Promise.all([f.remove(signed), f.raw(`/api/v1/management/tasks/${task.id}/advance`, "POST", { targetId: task.linkedTargets[0], expectedUpdatedAt: task.updatedAt })]);
    assert.equal(deletion.status, 204);
    assert.ok([200, 400].includes(launch.status));
    assert.ok(["report-preparation", "launched"].includes((await f.read(task.id)).releaseState!));
  } finally { await f.close(); }
});
