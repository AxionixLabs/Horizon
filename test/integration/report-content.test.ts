import assert from "node:assert/strict";
import test from "node:test";
import { flowActor, releaseFlowHttp } from "../helpers/release-flow-http.js";
import { prepareTaskStage } from "../helpers/release-testing-fixture.js";
import { ReleaseTestingService } from "../../src/release-testing/service.js";
import { TestReportService } from "../../src/test-reports/service.js";
import { editableReportContent, reportSourceBugs } from "../../src/test-reports/content.js";
import { renderTestReportMarkdown, renderTestReportPage } from "../../src/test-reports/page.js";
import type { TestReport } from "../../src/test-reports/types.js";

async function fixture() {
  const f = await releaseFlowHttp([1001, 1002].map(id => ({ id, product: 18, title: `缺陷 ${id}`, priority: 2, severity: 2, status: "active" as const, resolution: "", owner: "开发", openedAt: Date.now() })));
  const task = await f.create();
  await prepareTaskStage(new ReleaseTestingService(f.repository), task.id, { progress: "install-running", progressStatus: "completed" });
  await f.advance(task.id);
  const report = await f.generate(task.id), service = new TestReportService(f.reports, f.repository);
  const input = { ...editableReportContent(report), expectedRevision: 0 };
  const path = `/api/v1/test-reports/${report.id}/content`;
  return { ...f, task, report, service, input, path,
    edit: (body: unknown, status = 200, actor = "root") => f.json<TestReport>(path, "PATCH", body, actor, status) };
}

test("reports freeze only requirement attachments, retain downloads and allow manual content without per-item conclusions", async () => {
  const f = await fixture();
  try {
    const tasks = new ReleaseTestingService(f.repository);
    await tasks.updateCandidate(f.task.id, { requirement: { source: "text", summary: "需求说明", sourceUrl: "https://docs.example.test/requirements" } });
    const data = Buffer.from("requirement attachment");
    for (const category of ["requirement", "submission", "testing"] as const) {
      await tasks.addAttachment(f.task.id, { fileName: `${category} <v2>.pdf`, mediaType: "application/pdf", size: data.length, data }, category);
    }
    const other = await f.create();
    await tasks.addAttachment(other.id, { fileName: "other.pdf", mediaType: "application/pdf", size: data.length, data }, "requirement");
    const report = await f.generate(f.task.id);
    const files = report.model.requirementAttachments!;
    assert.equal(files.length, 1);
    assert.equal(files[0]!.fileName, "requirement <v2>.pdf");
    assert.deepEqual(report.model.versionContents, [{ title: "需求说明\nhttps://docs.example.test/requirements", source: "requirements" }]);
    const html = renderTestReportPage(report), markdown = renderTestReportMarkdown(report);
    assert.match(html, /href="https:\/\/docs.example.test\/requirements"/);
    assert.match(html, /requirement &lt;v2&gt;\.pdf/);
    assert.doesNotMatch(html, /rd-change-result|结论待补充|submission &lt;v2&gt;|testing &lt;v2&gt;|other\.pdf/);
    assert.match(markdown, /需求附件[\s\S]*requirement <v2>\.pdf/);
    const download = await f.raw(`/api/v1/management/task-attachments/${files[0]!.id}`);
    assert.equal(download.status, 200);
    assert.deepEqual(Buffer.from(await download.arrayBuffer()), data);
    const edited = await f.json<TestReport>(`/api/v1/test-reports/${report.id}/content`, "PATCH", {
      ...editableReportContent(report), expectedRevision: 0,
      versionContents: [{ title: report.model.versionContents[0]!.title }, { title: "手动补充需求范围" }],
    });
    assert.deepEqual(edited.model.versionContents.map(item => item.source), ["requirements", "manual"]);
    assert.deepEqual(edited.model.requirementAttachments, files);
    await tasks.addAttachment(f.task.id, { fileName: "new.pdf", mediaType: "application/pdf", size: data.length, data }, "requirement");
    const next = await f.generate(f.task.id);
    assert.notEqual(next.id, report.id);
    assert.equal(next.model.requirementAttachments!.length, 2);
    assert.deepEqual((await f.reports.findReport(report.id))!.model.requirementAttachments, files);
  } finally { await f.close(); }
});

test("body corrections remain owner drafts, preserve source BUGs and audit, update fingerprints and exports", async () => {
  const f = await fixture();
  try {
    const task = await f.read(f.task.id);
    const input = { ...f.input, reportTitle: "修正后的报告", conclusion: "完成验证 <script>alert(1)</script>", risks: ["关注弱网恢复"],
      versionContents: [{ title: "设备连接" }], regressionScopeText: "登录\n设备控制", bugIds: [1002] };
    const edited = await f.edit(input);
    assert.equal(edited.approvalState, "draft");
    assert.deepEqual(await f.read(f.task.id), task);
    assert.equal(edited.reviewRevision, 1);
    assert.notEqual(edited.fingerprint, f.report.fingerprint);
    assert.deepEqual(edited.model.bugs.map(bug => bug.id), [1002]);
    assert.equal(edited.model.conclusion.unresolvedBugCount, 1);
    assert.deepEqual(edited.contentHistory?.[0]?.previousModel, f.report.model);
    assert.deepEqual(edited.contentHistory?.[0]?.removedBugIds, [1001]);
    assert.equal(edited.contentHistory?.[0]?.previousFingerprint, f.report.fingerprint);
    assert.equal(edited.contentHistory?.[0]?.fields.length, 6);
    assert.equal(edited.model.versionContents[0]?.source, "manual");
    assert.equal(reportSourceBugs(edited).length, 2);
    const html = renderTestReportPage(edited), md = renderTestReportMarkdown(edited);
    assert.match(html, /&lt;script&gt;/); assert.doesNotMatch(html, /<script>alert/);
    assert.doesNotMatch(html, /data-report-bug="1001"|报告评估|评审工作台/);
    assert.match(html, /data-report-ring-count>1</);
    assert.match(md, /修正后的报告/); assert.doesNotMatch(md, /\[#1001\]|评估不解|评审结果/);
    assert.equal((await f.generate(f.task.id)).id, f.report.id, "unchanged inputs reuse the corrected report");
    assert.equal((await f.service.getReport(f.report.id)).model.bugs.length, 1);
    const noop = await f.edit({ ...input, expectedRevision: 1 });
    assert.equal(noop.reviewRevision, 1);
    const versions = await f.service.getVersions(f.report.id);
    assert.equal(versions[0]?.corrections?.[0]?.userId, "root");
    assert.equal("previousModel" in versions[0]!.corrections![0]!, false);
    const restored = await f.edit({ ...input, expectedRevision: 1, bugIds: [1001, 1002] });
    assert.equal(restored.model.conclusion.unresolvedBugCount, 2);
    assert.deepEqual(restored.contentHistory?.[1]?.restoredBugIds, [1001]);
    assert.equal(restored.contentHistory?.[1]?.previousModel.bugs.length, 1);
    await f.submit(f.report.id);
    await assert.rejects(f.service.sign(f.report.id, flowActor("root"), 1), /内容或状态已变化/);
    const signed = await f.service.sign(f.report.id, flowActor("root"), 3);
    assert.equal(signed.fingerprint, restored.fingerprint);
    assert.equal(signed.signatures?.[0]?.reviewRevision, 3);
    await f.edit({ ...input, expectedRevision: 2 }, 400);
  } finally { await f.close(); }
});

test("correction input rejects unknown fields, invalid lists, arbitrary BUGs and unauthorized callers", async () => {
  const f = await fixture();
  try {
    await f.edit(f.input, 403, "member");
    for (const input of [null, [], {}, { ...f.input, model: {} }, { ...f.input, expectedRevision: -1 }, { ...f.input, expectedRevision: 0.5 },
      { ...f.input, reportTitle: " " }, { ...f.input, reportTitle: "x".repeat(301) }, { ...f.input, conclusion: 7 },
      { ...f.input, risks: "risk" }, { ...f.input, risks: Array(101).fill("risk") }, { ...f.input, risks: [""] },
      { ...f.input, versionContents: {} }, { ...f.input, versionContents: Array(101).fill({ title: "t" }) },
      { ...f.input, versionContents: [null] }, { ...f.input, versionContents: [{ title: "" }] },
      { ...f.input, versionContents: [{ title: "t", source: "requirements" }] },
      { ...f.input, versionContents: [{ title: "t", conclusion: "验证通过" }] },
      { ...f.input, regressionScopeText: "x".repeat(50001) }, { ...f.input, bugIds: {} }, { ...f.input, bugIds: [0] },
      { ...f.input, bugIds: [1001, 1001] }, { ...f.input, bugIds: [12345] }]) await f.edit(input, 400);
    assert.equal((await f.reports.findReport(f.report.id))?.reviewRevision, 0);
    await assert.rejects(f.service.updateContent("missing-report", f.input, flowActor("root")), /not found/);
  } finally { await f.close(); }
});

test("corrections serialize with signing, reject obsolete reports and roll back failed persistence", async () => {
  const f = await fixture();
  try {
    const save = f.reports.saveReport.bind(f.reports);
    f.reports.saveReport = async () => { throw new Error("offline"); };
    await f.edit({ ...f.input, bugIds: [] }, 500);
    f.reports.saveReport = save;
    assert.equal((await f.reports.findReport(f.report.id))?.fingerprint, f.report.fingerprint);
    const results = await Promise.allSettled([
      f.service.updateContent(f.report.id, { ...f.input, bugIds: [] }, flowActor("root")),
      f.service.changeApplication(f.report.id, "submit", 0, flowActor("root")),
    ]);
    assert.equal(results.filter(result => result.status === "fulfilled").length, 1);
    const current = await f.service.getReport(f.report.id);
    assert.equal(current.approvalState === "pending-signature", current.model.bugs.length === 2);
    if (current.approvalState === "pending-signature") return;
    await f.update(f.task.id, { title: "任务已更新" });
    await f.edit({ ...f.input, expectedRevision: 1 }, 400);
    const next = await f.generate(f.task.id);
    assert.equal(next.model.bugs.length, 2, "editing one report does not change the upstream source");
    await f.edit({ ...f.input, expectedRevision: 1 }, 400);
    await f.submit(next.id);
    await f.service.returnForRevision(next.id, "补充证据", 1, flowActor("root"));
    await assert.rejects(f.service.updateContent(next.id, { ...editableReportContent(next), expectedRevision: 1 }, flowActor("root")), /待确认/);
  } finally { await f.close(); }
});

test("only the currently bound task owner can correct reports as a member", async () => {
  const f = await fixture();
  try {
    const time = new Date().toISOString();
    await f.repository.savePersonnel([{ id: "owner", name: "测试主责", userId: "ding-owner", enabled: true, createdAt: time, updatedAt: time }]);
    const task = await f.read(f.task.id); task.assignees = { supportIds: [], relatedIds: [], ...task.assignees, ownerId: "owner" };
    await f.repository.saveCandidate(task);
    const actor = { ...flowActor("member"), personnelUserId: "ding-owner" };
    const sourceService = new TestReportService(f.reports, f.repository, { baseUrl: "https://zentao.test", async bugs() { return []; } });
    const report = await sourceService.generate(task.id, undefined, undefined, actor), input = { ...editableReportContent(report), expectedRevision: 0, bugIds: [] };
    await assert.rejects(f.service.updateContent(report.id, input, { ...actor, personnelUserId: "other" }), /任务主责/);
    const edited = await f.service.updateContent(report.id, input, actor);
    assert.equal(edited.model.bugs.length, 0);
    assert.equal(edited.approvalState, "draft");
  } finally { await f.close(); }
});
