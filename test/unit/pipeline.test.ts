import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { normalizePipelineFailure } from "../../src/events/pipeline.js";
import { formatPipelineFailure } from "../../src/release-formatter.js";
import { failureEvidence } from "../helpers/pipeline-fixture.js";

const fixture = {
  object_attributes: { id: 34, status: "failed", ref: "master", sha: "a".repeat(40), finished_at: "2026-09-15T13:00:00Z",
    variables: [{ key: "SECRET", value: "must-not-be-stored" }] },
  project: { name: "说明书", path_with_namespace: "neewer/shared-tech/Neewer.Project.Docs", web_url: "http://gitlab.example/manuals" },
  commit: { title: "更新操作说明" }, user: { name: "王工" },
  builds: [{ name: "manuals_release", status: "failed", failure_reason: "script_failure" }, { name: "optional", status: "failed", allow_failure: true }],
};

describe("NEEWER 流水线失败事件", () => {
  it("keeps project failure cards brief without repeating AI advice and raw logs", () => {
    const event = normalizePipelineFailure({ ...fixture, builds: [{ id: 12, name: "app_release", status: "failed", failure_reason: "script_failure" }] })!;
    const evidence = { ...failureEvidence(), jobName: "app_release", excerpt: "原始长日志".repeat(100) };
    event.payload.evidence = [evidence];
    event.payload.evidenceStatus = "complete";
    event.payload.aiSummary = { status: "generated", items: [{ ref: `job:${evidence.jobId}`, text: "建议检查报告文件格式。" }],
      apiStyle: "responses", model: "test", generatedAt: event.occurredAt, promptVersion: "test" };
    const card = formatPipelineFailure(event.payload);
    assert.match(card.markdown, /建议检查报告文件格式/);
    assert.match(card.markdown, /部署结果/);
    assert.match(card.markdown, /\n---\n/);
    assert.doesNotMatch(card.markdown, /原始长日志/);
    assert(Array.from(card.markdown).length < 400);
    event.payload.aiSummary = undefined;
    const fallback = formatPipelineFailure(event.payload);
    assert.match(fallback.markdown, /线索：原始长日志/);
    assert.match(fallback.markdown, /…/);
    assert(Array.from(fallback.markdown).length < 450);
    assert.equal(evidence.excerpt, "原始长日志".repeat(100));
  });
  it("labels independent project failures and distinguishes notification failures from deployment failures", () => {
    const aggregate = normalizePipelineFailure({ ...fixture, builds: [{ id: 1, name: "release_notify", status: "failed" }] })!;
    assert.match(formatPipelineFailure(aggregate.payload).markdown, /上线通知未完成/);
    assert.match(formatPipelineFailure(aggregate.payload).markdown, /发布汇总通知/);
    for (const [prefix, name] of [["web", "Web 操作手册"], ["app", "App 测试报告"], ["ai", "AI 测试报告"]]) {
      const event = normalizePipelineFailure({ ...fixture, builds: [{ id: 1, name: prefix + "_notify", status: "failed" }] })!;
      const card = formatPipelineFailure(event.payload);
      assert(card.title.includes(name!));
      assert.match(card.markdown, /上线通知未完成/);
      assert.match(card.markdown, /发布通知/);
      assert.doesNotMatch(card.markdown, /自动发布未完成|ERP文档中心/);
    }
    const mixed = normalizePipelineFailure({ ...fixture, builds: [
      { id: 1, name: "web_check", status: "failed" }, { id: 2, name: "app_release", status: "failed" },
      { id: 3, name: "ai_check", status: "success" },
    ] })!;
    const card = formatPipelineFailure(mixed.payload);
    assert.match(card.title, /Web 操作手册.*App 测试报告/);
    assert.doesNotMatch(card.title, /AI 测试报告/);
    assert.match(card.markdown, /内容校验/);
    assert.match(card.markdown, /构建与发布/);
  });
  it("仅通知失败状态，按流水线去重并排除敏感变量", () => {
    for (const status of ["success", "running", "pending", "canceled"]) {
      assert.equal(normalizePipelineFailure({ ...fixture, object_attributes: { ...fixture.object_attributes, status } }), undefined);
    }
    assert.equal(normalizePipelineFailure(null), undefined);
    const event = normalizePipelineFailure(fixture)!;
    assert.equal(event.dedupKey, normalizePipelineFailure(fixture)!.dedupKey);
    assert.doesNotMatch(JSON.stringify(event), /SECRET|must-not-be-stored|variables/);
    assert.deepEqual(event.payload.failures, ["manuals_release · 脚本执行失败"]);
    const card = formatPipelineFailure(event.payload);
    assert.match(card.title, /NEEWER · CI\/CD · ERP文档中心.*流水线失败/);
    assert.match(card.markdown, /21:00/);
    assert.equal(card.actions?.[0]?.title, "查看失败详情");
  });

  it("保留元数据缺省时的可操作入口", () => {
    const payload = { object_attributes: { id: 35, status: "failed", sha: "b".repeat(40) },
      project: { path_with_namespace: "team/other", web_url: "https://gitlab.example/other/" } };
    const event = normalizePipelineFailure(payload)!;
    assert.equal(event.payload.pipelineUrl, "https://gitlab.example/other/-/pipelines/35");
    assert.match(formatPipelineFailure(event.payload).markdown, /确认执行环节/);
    const unknown = normalizePipelineFailure({ ...payload, builds: [{ status: "failed" }, null, []] })!;
    assert.deepEqual(unknown.payload.failures, ["构建任务 · 执行失败"]);
  });

  it("拒绝无效流水线标识、时间和按钮协议", () => {
    for (const payload of [
      { ...fixture, project: { ...fixture.project, web_url: "bad" } },
      { ...fixture, project: { ...fixture.project, web_url: "javascript:alert(1)" } },
      { ...fixture, project: { ...fixture.project, web_url: "http://user:password@gitlab.example" } },
      { ...fixture, object_attributes: { ...fixture.object_attributes, id: -1 } },
      { ...fixture, object_attributes: { ...fixture.object_attributes, sha: "bad" } },
      { ...fixture, object_attributes: { ...fixture.object_attributes, finished_at: "bad" } },
    ]) assert.throws(() => normalizePipelineFailure(payload), /NEEWER/);
  });
});
