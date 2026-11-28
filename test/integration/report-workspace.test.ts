import assert from "node:assert/strict";
import test from "node:test";
import { releaseFlowHttp } from "../helpers/release-flow-http.js";
import { prepareTaskStage } from "../helpers/release-testing-fixture.js";
import { ReleaseTestingService } from "../../src/release-testing/service.js";
import type { ReportTaskWorkspace } from "../../src/test-reports/types.js";
import { reportDeletionVersion } from "../../src/test-reports/report-list.js";

test("task report workspace isolates history, overlaps and deletion while enforcing generation permissions", async () => {
  const f = await releaseFlowHttp();
  try {
    const task = await f.create(), other = await f.create();
    const path = `/api/v1/test-reports/workspace/data?candidateId=${task.id}`;
    const empty = await f.json<ReportTaskWorkspace>(path);
    assert.equal(empty.canGenerate, true); assert.equal(empty.reports.length, 0);
    assert.equal(empty.targets.some(target => target.ready), false);
    assert.equal((await f.json<ReportTaskWorkspace>(path, "GET", undefined, "member")).canGenerate, false);
    assert.equal((await f.raw("/api/v1/test-reports/workspace/data")).status, 400);
    assert.equal((await f.raw("/api/v1/test-reports/workspace?candidateId=missing-task")).status, 404);
    await prepareTaskStage(new ReleaseTestingService(f.repository), task.id, { progress: "install-running", progressStatus: "completed" });
    await f.advance(task.id);
    const ready = await f.json<ReportTaskWorkspace>(path);
    assert.equal(ready.targets.filter(target => target.ready).length, 3);
    await f.generate(task.id, 403, "member");
    const first = await f.generate(task.id, 201, "root", ["home-android", "home-ios"]);
    const server = await f.generate(task.id, 201, "root", ["home-server"]);
    let history = (await f.json<ReportTaskWorkspace>(path)).reports;
    assert.equal(history.length, 2); assert.equal(history.every(item => item.isCurrent), true);
    assert.deepEqual((await f.json<ReportTaskWorkspace>(`/api/v1/test-reports/workspace/data?candidateId=${other.id}`)).reports, []);
    assert.equal((await f.raw(`/api/v1/test-reports/workspace?candidateId=${other.id}&report=${first.id}`)).status, 404, "cannot read another task's report through this workspace");
    await f.update(task.id, { requirement: { source: "text", summary: "新需求" } });
    const replacement = await f.generate(task.id, 201, "root", ["home-android"]);
    history = (await f.json<ReportTaskWorkspace>(path)).reports;
    assert.equal(history.find(item => item.id === first.id)?.isCurrent, false, "partial overlap replaces the entire earlier report");
    assert.equal(history.find(item => item.id === server.id)?.isCurrent, true);
    assert.ok(history.find(item => item.id === first.id)?.blockedReason);
    const response = await f.raw(`/api/v1/test-reports/workspace?candidateId=${task.id}&report=${first.id}`);
    assert.equal(response.status, 200);
    const html = await response.text();
    assert.match(html, /本版仅供查阅/); assert.match(html, /打开新版/); assert.match(html, /data-workspace-task/);
    assert.match(response.headers.get("content-security-policy") ?? "", /frame-ancestors 'none'/);
    const removed = await f.raw(`/api/v1/test-reports/${replacement.id}`, "DELETE", { expectedVersion: reportDeletionVersion(replacement) });
    assert.equal(removed.status, 204);
    history = (await f.json<ReportTaskWorkspace>(path)).reports;
    assert.ok(history.find(item => item.id === replacement.id)?.deletedAt);
    assert.equal(history.find(item => item.id === first.id)?.isCurrent, false, "deletion never revives old approval");
    assert.equal((await f.raw(`/api/v1/test-reports/workspace?candidateId=${task.id}&report=${replacement.id}`)).status, 404);
  } finally { await f.close(); }
});

test("workspace escapes task text and keeps initial empty layout usable", async () => {
  const f = await releaseFlowHttp();
  try {
    const task = await f.create(undefined, '<img src=x onerror="alert(1)">');
    const response = await f.raw(`/api/v1/test-reports/workspace?candidateId=${task.id}&unsaved=1`);
    assert.equal(response.status, 200);
    const html = await response.text();
    assert.match(html, /&lt;img/); assert.doesNotMatch(html, /<img src=x/);
    assert.match(html, /原任务有未保存/); assert.match(html, /rw-empty/);
    assert.match(html, /<fieldset\b[^>]* disabled/);
  } finally { await f.close(); }
});
