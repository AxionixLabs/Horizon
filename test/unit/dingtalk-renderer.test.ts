import assert from "node:assert/strict";
import { it } from "node:test";
import { renderDingTalkMessage } from "../../src/notifications/channels/dingtalk-renderer.js";
import type { RenderedMessage } from "../../src/notifications/types.js";

it("applies channel navigation only to declared links while preserving the frozen neutral message", () => {
  const message: RenderedMessage = { title: "title", markdown: "正文\n[#42](https://zentao.test/bug/42)\n[普通](https://example.test/)",
    links: [{ url: "https://zentao.test/bug/42", openIn: "browser" }],
    actions: [{ title: "侧边栏", url: "https://example.test/history?a=1&b=2", openIn: "sidebar" },
      { title: "钉钉表格", url: "https://alidocs.dingtalk.com/i/nodes/base?entrance=data&sheetId=table" }] };
  const original = structuredClone(message), rendered = renderDingTalkMessage(message);
  assert.deepEqual(message, original);
  assert.match(rendered.markdown, /pc_slide=false/);
  assert.match(rendered.markdown, /\[普通\]\(https:\/\/example.test\/\)/);
  const button = new URL(rendered.actions![0]!.url);
  assert.equal(button.searchParams.get("pc_slide"), "true");
  assert.equal(button.searchParams.get("url"), original.actions![0]!.url);
  assert.equal(rendered.actions![1]!.url, original.actions![1]!.url);
  assert.throws(() => renderDingTalkMessage({ title: "x", markdown: "x", links: [{ url: "javascript:alert(1)", openIn: "browser" }] }), /HTTP or HTTPS/);
});
