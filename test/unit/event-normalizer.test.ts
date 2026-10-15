import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { normalizePushEvent } from "../../src/events/normalizer.js";
import { formatGitPush } from "../../src/git-push-formatter.js";

describe("push event normalizer", () => {
  it("keeps notification content while discarding changed file lists without mutating the webhook", () => {
    const commit = { id: "a".repeat(40), message: "恢复历史资料", author: { name: "王工" },
      added: ["需求/资料.docx"], modified: ["README.md"], removed: ["old.txt"] };
    const payload = { ref: "refs/heads/master", repository: { name: "manuals" },
      head_commit: commit, commits: [commit] };
    const result = normalizePushEvent(payload, "github");
    assert.deepEqual(formatGitPush(result.payload), formatGitPush(payload));
    const summary = result.payload as { head_commit: Record<string, unknown>; commits: Record<string, unknown>[] };
    for (const item of [summary.head_commit, summary.commits[0]!]) {
      for (const field of ["added", "modified", "removed"]) assert.equal(Object.hasOwn(item, field), false);
      assert.equal(item.id, commit.id);
    }
    assert.deepEqual(commit.added, ["需求/资料.docx"]);
    assert.deepEqual(commit.modified, ["README.md"]);
    assert.deepEqual(commit.removed, ["old.txt"]);
  });

  it("normalizes GitHub metadata and uses the pushed head for idempotency", () => {
    const result = normalizePushEvent({
      ref: "refs/heads/main",
      after: "head-sha",
      repository: { name: "relayhub" },
      pusher: { name: "alice" },
      head_commit: { id: "head-sha", timestamp: "2026-01-01T00:00:00Z" },
      commits: [{ id: "older-sha" }, { id: "head-sha" }],
    }, "github");

    assert.equal(result.type, "push");
    assert.equal(result.source, "github");
    assert.equal(result.repository, "relayhub");
    assert.equal(result.branch, "main");
    assert.equal(result.actor, "alice");
    assert.equal(result.commit, "head-sha");
    assert.equal(result.occurredAt, "2026-01-01T00:00:00Z");
    assert.equal(result.dedupKey, "github:push:relayhub:head-sha");
  });

  it("normalizes GitLab project and actor fields", () => {
    const result = normalizePushEvent({
      ref: "refs/tags/v1.0.0",
      after: "tag-sha",
      event_created_at: "2026-01-02T00:00:00Z",
      project: { name: "service" },
      user_name: "bob",
    }, "gitlab");

    assert.equal(result.repository, "service");
    assert.equal(result.branch, "v1.0.0");
    assert.equal(result.actor, "bob");
    assert.equal(result.occurredAt, "2026-01-02T00:00:00Z");
  });

  it("keeps a deterministic identity when a push has no commit SHA", () => {
    const payload = { ref: "refs/heads/main", repository: { name: "relayhub" }, commits: [] };
    assert.equal(normalizePushEvent(payload, "github").dedupKey, normalizePushEvent(payload, "github").dedupKey);
  });
});
