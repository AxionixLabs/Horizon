import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { normalizePushEvent } from "../../src/events/normalizer.js";

describe("push event normalizer", () => {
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
});
