import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { describe, it } from "node:test";
import { loadAccessConfig } from "../../src/security/config.js";
import { authorizeAdmin, authorizeWebhook } from "../../src/security/http.js";

describe("notification access policy", () => {
  it("requires an independent management token and validates configuration without exposing values", () => {
    assert.equal(authorizeAdmin(undefined, undefined), 503);
    const token = "a".repeat(40), settings = loadAccessConfig({ ADMIN_API_TOKEN: token, WEBHOOK_TRUSTED_IPS: "" });
    assert.equal(authorizeAdmin(settings, undefined), 401);
    assert.equal(authorizeAdmin(settings, "Bearer wrong"), 401);
    assert.equal(authorizeAdmin(settings, `Bearer ${token}`), undefined);
    for (const key of ["ADMIN_API_TOKEN", "WEBHOOK_GITLAB_TOKEN", "WEBHOOK_GITHUB_SECRET", "WEBHOOK_RELEASE_TOKEN"]) {
      assert.throws(() => loadAccessConfig({ [key]: "private-short" }), error => error instanceof Error && !error.message.includes("private-short"));
    }
    assert.throws(() => loadAccessConfig({ WEBHOOK_TRUSTED_IPS: "192.168.2.0/24" }), /exact IPv4 or IPv6/);
    assert.deepEqual(loadAccessConfig({}).trustedWebhookIps, ["127.0.0.1", "::1"]);
  });

  it("keeps release artifact credentials independent from webhook and admin credentials", () => {
    const admin = "a".repeat(40), webhook = "w".repeat(40);
    const settings = loadAccessConfig({ ADMIN_API_TOKEN: admin, WEBHOOK_RELEASE_TOKEN: webhook });
    assert.equal(settings.releaseToken, webhook);
    assert.equal(settings.releaseUploadToken, undefined);
    assert.equal(settings.releaseReadToken, undefined);
    const upload = "u".repeat(40), read = "r".repeat(40);
    const scoped = loadAccessConfig({ ADMIN_API_TOKEN: admin, WEBHOOK_RELEASE_TOKEN: webhook,
      RELEASE_UPLOAD_TOKEN: upload, RELEASE_READ_TOKEN: read });
    assert.equal(scoped.releaseUploadToken, upload);
    assert.equal(scoped.releaseReadToken, read);
  });

  it("authenticates each webhook protocol and rejects modified bodies, conflicting sources and IP fallback with a configured secret", () => {
    const token = "x".repeat(40), settings = loadAccessConfig({ WEBHOOK_GITLAB_TOKEN: token,
      WEBHOOK_GITHUB_SECRET: token, WEBHOOK_RELEASE_TOKEN: token, WEBHOOK_TRUSTED_IPS: "127.0.0.1" });
    const body = Buffer.from('{"message":"中文"}');
    const github = { "x-github-event": "push", "x-hub-signature-256": `sha256=${createHmac("sha256", token).update(body).digest("hex")}` };
    assert.equal(authorizeWebhook(settings, github, body, "8.8.8.8"), true);
    assert.equal(authorizeWebhook(settings, github, Buffer.from("changed"), "127.0.0.1"), false);
    assert.equal(authorizeWebhook(settings, { "x-gitlab-event": "Push Hook", "x-gitlab-token": token }, body), true);
    assert.equal(authorizeWebhook(settings, { "x-gitlab-event": "Push Hook" }, body, "127.0.0.1"), false);
    assert.equal(authorizeWebhook(settings, { "x-relayhub-event": "release", authorization: `Bearer ${token}` }, body), true);
    assert.equal(authorizeWebhook(settings, { ...github, "x-relayhub-event": "release" }, body), false);
    assert.equal(authorizeWebhook(settings, { ...github, "x-gitlab-event": "Push Hook" }, body), false);
    assert.equal(authorizeWebhook(settings, {}, body, "127.0.0.1"), false);
  });

  it("permits legacy webhook sources only by exact socket address and never trusts forwarded headers", () => {
    const settings = loadAccessConfig({ WEBHOOK_TRUSTED_IPS: "192.168.2.100,::1" });
    const headers = { "x-gitlab-event": "Pipeline Hook", "x-forwarded-for": "192.168.2.100" };
    assert.equal(authorizeWebhook(settings, headers, Buffer.alloc(0), "::ffff:192.168.2.100"), true);
    assert.equal(authorizeWebhook(settings, headers, Buffer.alloc(0), "192.168.2.101"), false);
    assert.equal(authorizeWebhook(settings, headers, Buffer.alloc(0)), false);
  });
});
