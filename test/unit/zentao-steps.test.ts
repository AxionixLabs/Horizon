import assert from "node:assert/strict";
import { it } from "node:test";
import { bugStepsText, formatBugSteps } from "../../src/zentao-webhook/steps.js";

it("keeps operation steps, results and expectations readable, with explicit placeholders for screenshots", () => {
  const result = bugStepsText('<p>[步骤]</p><ol><li>打开&nbsp;设置</li><li>点击<strong>保存</strong><br>等待 3 秒</li></ol>'
    + '<p>[结果]</p><p>提示 A &lt; B &amp; C &gt; D</p><img src="http://private.test/screenshot.png" onerror="bad()">'
    + '<div>[期望]</div><div>成功保存 &#x1F600; &#20013; &mdash; &quot;完成&quot;</div>');
  assert.match(result, /• 打开 设置\n• 点击保存\n等待 3 秒/);
  assert.match(result, /A < B & C > D/);
  assert.match(result, /图片请查看 BUG 详情/);
  assert.match(result, /成功保存 😀 中 — "完成"/);
  assert.doesNotMatch(result, /private\.test|onerror|<img|<p>|<strong>/);
});

it("renders rich text and encoded markup as inert text in one compact fallback paragraph", () => {
  const result = formatBugSteps('<!-- hidden --><script>alert(1)</script><style>hidden</style><iframe>hidden</iframe>'
    + '<p>&lt;script&gt;文字&lt;/script&gt; [链接](javascript:bad) @所有人</p>'
    + '<p>&#0; &#xD800; &#x110000; &unknown;</p>');
  assert.doesNotMatch(result, /hidden|alert\(1\)|<script>/);
  assert.match(result, /\\<script\\>文字\\<\/script\\>/);
  assert.match(result, /\\\[链接\\\]\\\(javascript:bad\\\)/);
  assert.match(result, /� � � &unknown;/);
  assert.equal(formatBugSteps("1. 打开页面\r\n\t2. 点击保存\n\n实际结果：报错\u0000"), "1\\. 打开页面 2\\. 点击保存 实际结果：报错");
});

it("handles empty or image-only steps, old frozen events and long descriptions without splitting Unicode", () => {
  assert.equal(formatBugSteps(), "暂无操作步骤，请查看 BUG 详情。");
  assert.equal(formatBugSteps("<p><br></p><p>&nbsp;</p>"), "暂无操作步骤，请查看 BUG 详情。");
  assert.equal(formatBugSteps('<img src="/image.png">'), "（图片请查看 BUG 详情）");
  const long = formatBugSteps("😀".repeat(121));
  assert.equal(Array.from(long.split("\n\n")[0]!).length, 120);
  assert(long.split("\n\n")[0]!.endsWith("…"));
  assert.doesNotMatch(long, /�/);
  assert.match(long, /完整步骤请查看 BUG 详情/);
  const lines = formatBugSteps(Array.from({ length: 41 }, (_, i) => `第${i + 1}步`).join("\n"));
  assert.doesNotMatch(lines, /第40步/);
  assert.doesNotMatch(lines, /第41步/);
  assert.match(lines, /完整步骤请查看 BUG 详情/);
});
