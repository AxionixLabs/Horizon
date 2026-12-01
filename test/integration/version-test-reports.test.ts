import assert from "node:assert/strict";
import test from "node:test";
import { releaseFlowHttp } from "../helpers/release-flow-http.js";
import { prepareTaskStage } from "../helpers/release-testing-fixture.js";
import { ReleaseTestingService } from "../../src/release-testing/service.js";
import { releasePlatformOptions } from "../../src/test-reports/release-plan.js";
import { workspaceRequirements } from "../../src/test-reports/workspace-view.js";
import { renderTestReportMarkdown } from "../../src/test-reports/page.js";
import type { TestReport, ReportTaskWorkspace } from "../../src/test-reports/types.js";

type Fixture = Awaited<ReturnType<typeof releaseFlowHttp>>;
async function ready(f: Fixture, title: string, targets: string[]) {
  const task = await f.create(targets, title);
  await prepareTaskStage(new ReleaseTestingService(f.repository), task.id, { progress: "release-flow" });
  return task;
}

test("version reports derive every applicable requirement scope, preserve test versions and distinguish release versions from report revisions", async () => {
  const f = await releaseFlowHttp();
  try {
    const a = await ready(f, "需求 A", ["home-android", "home-ios"]), b = await ready(f, "需求 B", ["home-android", "home-ios"]), c = await ready(f, "需求 C", ["home-android"]);
    await f.update(a.id, { submissions: { "home-android": { version: "1.3.0-rc1" } } });
    const body = { candidateId: a.id, release: { version: "1.3.0", candidateIds: [c.id, a.id, b.id], platforms: ["ios", "android"] } };
    const workspace = await f.json<ReportTaskWorkspace>(`/api/v1/test-reports/workspace/data?candidateId=${a.id}`);
    const ios = releasePlatformOptions(workspaceRequirements(workspace)).find(option => option.platform === "ios")!;
    assert.equal(ios.total, 2); assert.equal(ios.completed, 2); assert.equal(ios.ready, true);
    assert.equal(ios.members.find(member => member.candidateId === c.id)?.applicable, false);
    const report = await f.json<TestReport>("/api/v1/test-reports", "POST", body, "root", 201);
    assert.equal(report.model.release?.version, "1.3.0"); assert.equal(report.version, 1);
    assert.match(report.model.document.reportTitle, /1\.3\.0 测试报告/);
    assert.deepEqual(report.scopes?.find(scope => scope.candidateId === c.id)?.targetIds, ["home-android"]);
    assert.equal(report.model.platformResults.length, 5);
    assert.ok(report.model.document.clientVersions.some(version => version.includes("1.3.0-rc1")), "release labels never overwrite actual test build versions");
    assert.match(renderTestReportMarkdown(report), /发布版本：1\.3\.0/);
    const repeated = await f.json<TestReport>("/api/v1/test-reports", "POST", { ...body, release: { ...body.release, candidateIds: [a.id, b.id, c.id], platforms: ["android", "ios"] } }, "root", 201);
    assert.equal(repeated.id, report.id, "input order does not create duplicate reports");
    const next = await f.json<TestReport>("/api/v1/test-reports", "POST", { ...body, release: { ...body.release, version: "1.3.1" } }, "root", 201);
    assert.notEqual(next.id, report.id); assert.equal(next.version, 2); assert.equal(next.model.release?.version, "1.3.1");
    await f.submit(next.id); await f.sign(next.id, "admin");
    for (const task of [a, b, c]) for (const target of task.linkedTargets) assert.equal((await f.read(task.id)).targetProgress?.[target]?.releaseReportId, next.id);
    assert.equal((await f.json<TestReport>(`/api/v1/test-reports/${report.id}`)).model.release?.version, "1.3.0", "history retains its original release version");
  } finally { await f.close(); }
});

test("unfinished applicable platforms block the whole version scope and malformed selections cannot silently omit requirements", async () => {
  const f = await releaseFlowHttp();
  try {
    const a = await ready(f, "需求 A", ["home-android", "home-ios"]), b = await ready(f, "需求 B", ["home-android", "home-ios"]);
    const partial = await f.read(b.id); partial.targetProgress!["home-ios"]!.currentProgress = "install-running"; delete partial.targetProgress!["home-ios"]!.releaseState;
    await f.repository.saveCandidate(partial);
    const release = { version: "1.3.0", candidateIds: [a.id, b.id], platforms: ["android"] };
    const create = (value: unknown, extra = {}) => f.raw("/api/v1/test-reports", "POST", { candidateId: a.id, release: value, ...extra });
    const blocked = await create({ ...release, platforms: ["android", "ios"] });
    assert.equal(blocked.status, 400); assert.match(await blocked.text(), /需求 B/);
    for (const value of [{ ...release, version: "" }, { ...release, version: "1.3.0\n" }, { ...release, candidateIds: [a.id, a.id] }, { ...release, platforms: ["android", "android"] }, { ...release, platforms: ["missing"] }, { ...release, platforms: ["windows"] }, { ...release, candidateIds: [b.id] }]) assert.equal((await create(value)).status, 400);
    assert.equal((await create(release, { scopes: [{ candidateId: a.id, targetIds: ["home-android"] }] })).status, 400);
    assert.equal((await create(release, { targetIds: ["home-android"] })).status, 400);
    const c = await ready(f, "仅 iOS 需求", ["home-ios"]);
    assert.equal((await create({ ...release, candidateIds: [a.id, b.id, c.id] })).status, 400, "a selected requirement cannot disappear from all chosen platforms");
    const report = await f.json<TestReport>("/api/v1/test-reports", "POST", { candidateId: a.id, release }, "root", 201);
    assert.ok(report.scopes?.every(scope => scope.targetIds.length === 1));
    await f.submit(report.id); await f.sign(report.id, "admin");
    assert.equal((await f.read(b.id)).targetProgress?.["home-ios"]?.currentProgress, "install-running");
  } finally { await f.close(); }
});

test("adding an applicable platform to a selected requirement invalidates the frozen release scope", async () => {
  const f = await releaseFlowHttp();
  try {
    const a = await ready(f, "需求 A", ["home-android", "home-ios"]), b = await ready(f, "需求 B", ["home-android"]);
    const report = await f.json<TestReport>("/api/v1/test-reports", "POST", { candidateId: a.id, release: { version: "1.3.0", candidateIds: [a.id, b.id], platforms: ["android", "ios"] } }, "root", 201);
    await f.update(b.id, { linkedTargets: ["home-android", "home-ios"] });
    const changed = await f.json<TestReport>(`/api/v1/test-reports/${report.id}`);
    assert.match(changed.invalidReason ?? "", /平台适用范围已变化/);
    await f.submit(report.id, "root", 400);
  } finally { await f.close(); }
});
