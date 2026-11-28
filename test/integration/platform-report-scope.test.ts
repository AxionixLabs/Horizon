import assert from "node:assert/strict";
import test from "node:test";
import { releaseFlowHttp, flowActor, flowTargets } from "../helpers/release-flow-http.js";
import { ReleaseTestingService } from "../../src/release-testing/service.js";
import type { TestReport } from "../../src/test-reports/types.js";

async function setup() {
  const f = await releaseFlowHttp(); const task = await f.create(); const tasks = new ReleaseTestingService(f.repository);
  for (const targetId of flowTargets) {
    await tasks.correctCandidateStage(task.id, { targetId, progress: "install-running", reason: "独立平台报告验收", expectedUpdatedAt: (await f.read(task.id)).updatedAt }, flowActor());
    await f.update(task.id, { targetId, progressStatus: "completed" }); await f.advance(task.id, 200, "root", targetId);
  }
  return { ...f, task, tasks };
}

test("disjoint reports stay signable and independently current after sibling edits, attachments and signatures", async () => {
  const f = await setup(), [android, ios, server] = flowTargets as [string, string, string];
  try {
    const a = await f.generate(f.task.id, 201, "root", [android]);
    await f.update(f.task.id, { testing: { [ios]: { content: "iOS 范围独立变化" } } });
    await f.tasks.addAttachment(f.task.id, { fileName: "ios.txt", mediaType: "text/plain", size: 1, data: Buffer.from("a") }, "testing", ios);
    const b = await f.generate(f.task.id, 201, "root", [ios, server]);
    (await f.submit(b.id), await f.sign(b.id, "root")); (await f.submit(a.id), await f.sign(a.id, "admin"));
    for (const target of [ios, server]) assert.equal((await f.read(f.task.id)).targetProgress![target]!.releaseReportId, b.id);
    assert.equal((await f.reports.findLatestReport(f.task.id, android))!.id, a.id);
    assert.equal((await f.reports.findLatestReport(f.task.id, ios))!.id, b.id);
    const list = await f.json<{ items: Array<{ id: string }> }>("/api/v1/test-reports/list");
    assert.deepEqual(new Set(list.items.map(item => item.id)), new Set([a.id, b.id]));
    await f.advance(f.task.id, 200, "root", android);
    const signedB = await f.json<TestReport>(`/api/v1/test-reports/${b.id}`);
    assert.equal(signedB.invalidReason, undefined);
    await f.update(f.task.id, { submissions: { [ios]: { version: "3.0" } } });
    const changed = await f.read(f.task.id);
    assert.equal(changed.targetProgress![ios]!.releaseState, "report-preparation");
    assert.equal(changed.targetProgress![server]!.releaseState, "pending-release");
    assert.equal(changed.targetProgress![android]!.releaseState, "launched");
    assert.match((await f.json<TestReport>(`/api/v1/test-reports/${b.id}`)).signingBlockedReason!, /失效/);
    const replacement = await f.generate(f.task.id, 201, "root", [ios]);
    (await f.submit(replacement.id), await f.sign(replacement.id, "root")); await f.advance(f.task.id, 200, "root", ios);
    await f.advance(f.task.id, 200, "root", server);
    assert.equal((await f.read(f.task.id)).releaseState, "launched");
  } finally { await f.close(); }
});

test("one combined report freezes exactly the selected platform sources and overlapping replacement cannot revive history", async () => {
  const f = await setup(), [android, ios, server] = flowTargets as [string, string, string];
  try {
    await f.update(f.task.id, { submissions: { [android]: { version: "2.0" }, [ios]: { version: "3.0" }, [server]: { version: "private" } }, testing: { [android]: { compatibilityVersionIds: ["android-16"] }, [ios]: { compatibilityVersionIds: ["ios-18"] }, [server]: { content: "private" } } });
    const combined = await f.generate(f.task.id, 201, "root", [ios, android]);
    assert.deepEqual(combined.targetIds, [android, ios]);
    assert.deepEqual(combined.model.platformResults.map(value => value.targetId), [android, ios]);
    assert.deepEqual(combined.model.document.clientVersions, ["Android 2.0", "iOS 3.0"]);
    assert.ok(combined.model.compatibilitySystems);
    assert.deepEqual(new Set(combined.model.compatibilitySystems.map(system => system.targetId)), new Set([android, ios]));
    assert.equal(combined.model.compatibilitySystems.every(system => system.targetId !== server), true);
    await f.update(f.task.id, { linkedTargets: [server, ios, android] });
    assert.equal((await f.generate(f.task.id, 201, "root", [android, ios])).id, combined.id);
    const single = await f.generate(f.task.id, 201, "root", [android]);
    await f.sign(combined.id, "root", 400);
    const historical = await f.json<TestReport>(`/api/v1/test-reports/${combined.id}`);
    assert.equal(historical.latestReportId, single.id);
    const list = await f.json<{ items: Array<{ id: string; deletionVersion: string }> }>("/api/v1/test-reports/list?versions=all");
    const row = list.items.find(item => item.id === single.id)!;
    assert.equal((await f.raw(`/api/v1/test-reports/${single.id}`, "DELETE", { expectedVersion: row.deletionVersion })).status, 204);
    assert.equal(await f.reports.findLatestReport(f.task.id, android), undefined);
    await f.sign(combined.id, "root", 400);
    const iosReport = await f.generate(f.task.id, 201, "root", [ios]);
    (await f.submit(iosReport.id), await f.sign(iosReport.id, "admin"));
    const fresh = await f.generate(f.task.id, 201, "root", [android]);
    (await f.submit(fresh.id), await f.sign(fresh.id, "admin"));
    await f.update(f.task.id, { requirement: { source: "text", summary: "共用需求变化" } });
    for (const id of [android, ios]) assert.equal((await f.read(f.task.id)).targetProgress![id]!.releaseState, "report-preparation");
  } finally { await f.close(); }
});
