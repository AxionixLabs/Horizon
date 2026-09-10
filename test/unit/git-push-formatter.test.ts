import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { formatGitPush, normalizeCommitMarkdown } from "../../src/git-push-formatter.js";

describe("Git push formatter", () => {
  it("formats GitHub and GitLab compatible fields", () => {
    const result = formatGitPush({ ref: "refs/heads/main", repository: { name: "relay_hub" },
      pusher: { name: "alice" }, commits: [{ id: "abcdef123456", message: "feat: notify\n\n## Details\n  - first" }] });
    assert.equal(result.title, "relay_hub · main");
    assert.match(result.markdown, /\*\*📦 relay\\_hub · main\*\*/);
    assert.match(result.markdown, /👤.*提交人/);
    assert.match(result.markdown, /🔖.*Commit/);
    assert.match(result.markdown, /\*\*📝 提交信息\*\*/);
    assert.match(result.markdown, /提交人：.*alice/);
    assert.match(result.markdown, /\*\*feat: notify\*\*/);
    assert.match(result.markdown, /\*\*Details\*\*/);
    assert.match(result.text, /^📦 relay_hub · main/m);
    assert.match(result.text, /^👤 提交人： alice$/m);
    assert.match(result.text, /^🔖 Commit： abcdef12$/m);
    assert.match(result.text, /^📝 提交信息$/m);
    assert.equal(result.commitCount, 1);
  });

  it("keeps the single-commit DingTalk text layout stable", () => {
    const result = formatGitPush({
      ref: "refs/heads/main",
      project: { name: "RelayHub" },
      user_name: "王铖",
      commits: [{ id: "d4ccd29c1234", message: "fix: preserve emoji in DingTalk notifications" }],
    });

    assert.equal(result.text, [
      "📦 RelayHub · main",
      "👤 提交人： 王铖",
      "🔖 Commit： d4ccd29c",
      "📝 提交信息",
      "fix: preserve emoji in DingTalk notifications",
    ].join("\n"));
  });

  it("limits output to ten commits", () => {
    const commits = Array.from({ length: 12 }, (_, index) => ({ id: `${index}`.padStart(8, "0"), message: `commit ${index}` }));
    const result = formatGitPush({ ref: "refs/tags/v1", project: { name: "app" }, commits });
    assert.match(result.markdown, /另有 2 条提交未展示/);
    assert.doesNotMatch(result.markdown, /commit 11/);
    assert.match(result.text, /另有 2 条提交未展示/);
    assert.doesNotMatch(result.text, /commit 11/);
  });

  it("normalizes headings, lists and blank lines", () => {
    assert.equal(normalizeCommitMarkdown("## Header\n   - item\n\n\n\ntext"), "**Header**\n- item\n\ntext");
  });
});
