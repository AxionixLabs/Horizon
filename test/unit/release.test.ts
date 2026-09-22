import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { normalizeReleaseEvent } from "../../src/events/release.js";
import { formatRelease } from "../../src/release-formatter.js";

export const releasePayload = {
  status: "success", repository: "neewer/shared-tech/Neewer.Project.Docs", branch: "master",
  version: "release-1234567890abcdef1234", commit: "a".repeat(40), summary: "更新采购操作说明",
  actor: "王工", url: "http://192.168.2.83:8000/", pipelineUrl: "http://192.168.2.105:8000/project/-/pipelines/1",
  documents: 76, occurredAt: "2026-09-15T12:00:00Z",
};

describe("NEEWER 发布事件", () => {
  it("同一版本重试使用稳定去重标识，不同版本独立通知", () => {
    const first = normalizeReleaseEvent(releasePayload);
    const retry = normalizeReleaseEvent(releasePayload);
    assert.equal(first.type, "release");
    assert.equal(first.dedupKey, retry.dedupKey);
    assert.notEqual(first.id, retry.id);
    assert.notEqual(first.dedupKey, normalizeReleaseEvent({ ...releasePayload, version: "release-1234567890abcdef1235" }).dedupKey);
    // 复用正文的程序更新仍是一次新发布，不能被旧正文版本的通知吞掉。
    assert.notEqual(first.dedupKey, normalizeReleaseEvent({ ...releasePayload, commit: "b".repeat(40) }).dedupKey);
  });

  it("拒绝无效发布状态、元数据和按钮链接", () => {
    for (const payload of [null, [], {}, { ...releasePayload, status: "failed" },
      { ...releasePayload, documents: -1 }, { ...releasePayload, documents: 1.5 },
      { ...releasePayload, url: "not-a-url" }, { ...releasePayload, url: "javascript:alert(1)" },
      { ...releasePayload, url: "http://user:password@example.com" }, { ...releasePayload, commit: "bad" },
      { ...releasePayload, version: "preview-1234567890abcdef1234" }, { ...releasePayload, occurredAt: "bad" }]) {
      assert.throws(() => normalizeReleaseEvent(payload), /NEEWER/);
    }
  });

  it("品牌卡片展示摘要、北京时间和双按钮，并转义提交文本", () => {
    const event = normalizeReleaseEvent({ ...releasePayload, summary: "采购 [更新](https://example.com)" });
    const message = formatRelease(event.payload);
    assert.match(message.title, /NEEWER.*发布成功/);
    assert.match(message.markdown, /20:00/);
    assert.match(message.markdown, /76/);
    assert.match(message.markdown, /\\\[更新\\\]/);
    assert.deepEqual(message.actions?.map((action) => action.title), ["打开说明中心", "查看发布记录"]);
    assert.match(message.text!, /采购/);
  });
});
