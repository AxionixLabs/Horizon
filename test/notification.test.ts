import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { describe, it } from "node:test";
import { formatNotification, sign, verifyGitHubSignature, verifyGitLabSignature, verifySignature } from "../src/notification.js";

const webhook = { id: "00000000-0000-4000-8000-000000000001", name: "test", key: "test",
  secret: "secret", enabled: true, channelIds: [], eventAllowlist: ["build.failed"] };

describe("notification formatting and signatures", () => {
  it("normalizes a valid payload", () => {
    const value = formatNotification(webhook, { event: "build.failed", title: "Build", message: "Failed", severity: "error" });
    assert.equal(value.body, "Failed");
    assert.equal(value.severity, "error");
  });

  it("rejects disallowed events", () => {
    assert.throws(() => formatNotification(webhook, { event: "other", title: "x", body: "y" }), /not allowed/);
  });

  it("detects body tampering and expired signatures", () => {
    const body = Buffer.from('{"title":"x"}');
    const timestamp = Math.floor(Date.now() / 1000).toString();
    const signature = sign(webhook.secret, timestamp, body);
    assert.equal(verifySignature(webhook.secret, timestamp, signature, body, 300), true);
    assert.equal(verifySignature(webhook.secret, timestamp, signature, Buffer.from("changed"), 300), false);
    const old = (Math.floor(Date.now() / 1000) - 301).toString();
    assert.equal(verifySignature(webhook.secret, old, sign(webhook.secret, old, body), body, 300), false);
  });

  it("validates GitHub SHA-256 signatures", () => {
    const body = Buffer.from('{"ref":"refs/heads/main"}');
    const signature = `sha256=${sign(webhook.secret, "ignored", body)}`;
    const actual = `sha256=${createGitHubSignature(webhook.secret, body)}`;
    assert.equal(verifyGitHubSignature(webhook.secret, actual, body), true);
    assert.equal(verifyGitHubSignature(webhook.secret, signature, body), false);
  });

  it("validates GitLab Standard Webhooks signatures", () => {
    const key = Buffer.alloc(32, 7);
    const token = `whsec_${key.toString("base64")}`;
    const id = "delivery-id";
    const timestamp = Math.floor(Date.now() / 1000).toString();
    const body = Buffer.from('{"object_kind":"push"}');
    const digest = createHmac("sha256", key).update(`${id}.${timestamp}.`).update(body).digest("base64");
    assert.equal(verifyGitLabSignature(token, id, timestamp, `v1,${digest}`, body, 300), true);
    assert.equal(verifyGitLabSignature(token, id, timestamp, "v1,invalid", body, 300), false);
  });
});

function createGitHubSignature(secret: string, body: Buffer): string {
  return createHmac("sha256", secret).update(body).digest("hex");
}
