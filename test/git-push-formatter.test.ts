import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { formatGitPush, normalizeCommitMarkdown } from "../src/git-push-formatter.js";

const webhook = { id: "00000000-0000-4000-8000-000000000001", name: "git", key: "git", secret: "secret",
  enabled: true, channelIds: [], eventAllowlist: ["push"], provider: "github" as const,
  formatter: "github-gitlab-push" as const };

describe("Git push formatter", () => {
  it("formats GitHub and GitLab compatible fields as DingTalk Markdown", () => {
    const result = formatGitPush(webhook, {
      ref: "refs/heads/main", repository: { name: "relay_hub" }, pusher: { name: "alice" }, after: "abcdef123456",
      commits: [{ id: "abcdef123456", message: "feat: notify\n\n## Details\n  - first" }],
    });
    assert.equal(result.title, "relay_hub · main");
    assert.match(result.body, /提交人：.*alice/);
    assert.match(result.body, /\*\*feat: notify\*\*/);
    assert.match(result.body, /#### Details/);
    assert.equal(result.dedupKey, `${webhook.id}:push:abcdef123456`);
  });

  it("limits output to ten commits and reports omitted commits", () => {
    const commits = Array.from({ length: 12 }, (_, index) => ({ id: `${index}`.padStart(8, "0"), message: `commit ${index}` }));
    const result = formatGitPush(webhook, { ref: "refs/tags/v1", project: { name: "app" }, commits, after: "last" });
    assert.match(result.body, /另有 2 条提交未展示/);
    assert.doesNotMatch(result.body, /commit 11/);
  });

  it("normalizes headings, lists and excessive blank lines", () => {
    assert.equal(normalizeCommitMarkdown("## Header\n   - item\n\n\n\ntext"), "#### Header\n- item\n\ntext");
  });
});
