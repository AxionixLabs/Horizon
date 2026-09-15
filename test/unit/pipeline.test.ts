import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { normalizePipelineFailure } from "../../src/events/pipeline.js";
import { formatPipelineFailure } from "../../src/release-formatter.js";

const fixture = {
  object_attributes: { id: 34, status: "failed", ref: "master", sha: "a".repeat(40), finished_at: "2026-09-15T13:00:00Z",
    variables: [{ key: "SECRET", value: "must-not-be-stored" }] },
  project: { name: "说明书", path_with_namespace: "neewer/shared-tech/Neewer.Project.Docs", web_url: "http://gitlab.example/manuals" },
  commit: { title: "更新操作说明" }, user: { name: "王工" },
  builds: [{ name: "manuals_release", status: "failed", failure_reason: "script_failure" }, { name: "optional", status: "failed", allow_failure: true }],
};

describe("NEEWER 流水线失败事件", () => {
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
