import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { createRelayApplication } from "../../src/application.js";
import { createRelayHttpServer } from "../../src/server.js";
import { createReleaseArtifactModule } from "../../src/release-artifacts/module.js";

const token = "r".repeat(32);

async function withServer(run: (base: string) => Promise<void>): Promise<void> {
  const directory = await mkdtemp(join(tmpdir(), "relayhub-release-test-"));
  const access = { releaseUploadToken: token, releaseReadToken: token, trustedWebhookIps: [] };
  const application = createRelayApplication([createReleaseArtifactModule({ access }, undefined, directory)]);
  await application.initialize();
  const server = createRelayHttpServer({ releaseId: "test", access, notificationQueue: { driver: "inline" } }, application);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert(address && typeof address === "object");
  try { await run(`http://127.0.0.1:${address.port}`); }
  finally {
    await application.dispose();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(directory, { recursive: true, force: true });
  }
}

function form(content: string, version: string): FormData {
  const value = new FormData();
  value.set("project", "neewer-home");
  value.set("channel", "android");
  value.set("version", version);
  value.set("build", version.replaceAll(".", ""));
  value.set("release_notes", `release ${version}`);
  value.set("file", new Blob([Buffer.from(content)], { type: "application/vnd.android.package-archive" }), `home-${version}.apk`);
  return value;
}

describe("release artifact API", () => {
  it("does not fall back to admin or webhook credentials", async () => {
    const directory = await mkdtemp(join(tmpdir(), "relayhub-release-auth-test-"));
    const admin = "a".repeat(32), webhook = "w".repeat(32);
    const access = { adminToken: admin, releaseToken: webhook, trustedWebhookIps: [] };
    const application = createRelayApplication([createReleaseArtifactModule({ access }, undefined, directory)]);
    await application.initialize();
    const server = createRelayHttpServer({ releaseId: "test", access, notificationQueue: { driver: "inline" } }, application);
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    assert(address && typeof address === "object");
    try {
      const response = await fetch(`http://127.0.0.1:${address.port}/api/v1/releases`, { headers: { authorization: `Bearer ${admin}` } });
      assert.equal(response.status, 503);
    } finally {
      await application.dispose();
      await new Promise<void>(resolve => server.close(() => resolve()));
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("uploads, deduplicates, lists and downloads a package", async () => {
    await withServer(async base => {
      const headers = { authorization: `Bearer ${token}` };
      let response = await fetch(`${base}/api/v1/releases`, { method: "POST", headers, body: form("apk-one", "1.0.0") });
      assert.equal(response.status, 201);
      const created = await response.json() as { release: { id: string; sha256: string }; download_url: string };
      assert.match(created.release.id, /^rel_[a-f0-9]+$/);
      assert.equal(created.release.sha256.length, 64);

      response = await fetch(`${base}/api/v1/releases`, { method: "POST", headers, body: form("apk-one", "1.0.0") });
      assert.equal(response.status, 200);
      assert.equal((await response.json() as { duplicate: boolean }).duplicate, true);

      response = await fetch(`${base}/api/v1/releases?project=home&channel=android`, { headers });
      assert.equal(response.status, 200);
      const listed = await response.json() as Array<{ id: string; version?: string; releaseNotes?: string }>;
      assert.equal(listed.length, 1);
      assert.equal(listed[0]?.id, created.release.id);
      assert.equal(listed[0]?.version, "1.0.0");
      assert.equal(listed[0]?.releaseNotes, "release 1.0.0");

      response = await fetch(`${base}/api/v1/releases/latest?project=neewer-home&channel=android`, { headers });
      assert.equal((await response.json() as { id: string }).id, created.release.id);
      response = await fetch(`${base}/api/v1/releases/${created.release.id}`, { headers });
      assert.equal((await response.json() as { id: string }).id, created.release.id);
      response = await fetch(`${base}/api/v1/releases`);
      assert.equal(response.status, 401);

      response = await fetch(`${base}${created.download_url}`, { headers });
      assert.equal(response.status, 200);
      assert.equal(response.headers.get("x-release-sha256"), created.release.sha256);
      assert.deepEqual(Buffer.from(await response.arrayBuffer()), Buffer.from("apk-one"));
    });
  });

  it("keeps the newest ten packages in each project and channel", async () => {
    await withServer(async base => {
      const headers = { authorization: `Bearer ${token}` };
      for (let index = 0; index < 11; index++) {
        const response = await fetch(`${base}/api/v1/releases`, { method: "POST", headers, body: form(`apk-${index}`, `1.0.${index}`) });
        assert.equal(response.status, 201);
      }
      const response = await fetch(`${base}/api/v1/releases?project=neewer-home&channel=android`, { headers });
      const values = await response.json() as Array<{ version?: string }>;
      assert.equal(values.length, 10);
      assert.equal(values[0]?.version, "1.0.10");
      assert.equal(values.at(-1)?.version, "1.0.1");
    });
  });

  it("accepts a raw binary upload for desktop clients", async () => {
    await withServer(async base => {
      const response = await fetch(`${base}/api/v1/releases`, {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/octet-stream", "x-filename": "studio.ipa",
          "x-release-project": "neewer-studio", "x-release-channel": "ios-release", "x-release-version": "2.0.0" },
        body: Buffer.from("ipa-one"),
      });
      assert.equal(response.status, 201);
      const value = await response.json() as { release: { platform: string; project: string; channel: string; version?: string } };
      assert.deepEqual(value.release, { ...value.release, platform: "ios", project: "neewer-studio", channel: "ios-release", version: "2.0.0" });
    });
  });

  it("rejects unknown projects, channels and file types", async () => {
    await withServer(async base => {
      const headers = { authorization: `Bearer ${token}` };
      const invalidProject = new FormData();
      invalidProject.set("project", "unknown");
      invalidProject.set("channel", "android");
      invalidProject.set("file", new Blob([Buffer.from("apk")]), "unknown.apk");
      let response = await fetch(`${base}/api/v1/releases`, { method: "POST", headers, body: invalidProject });
      assert.equal(response.status, 400);

      const invalidFile = new FormData();
      invalidFile.set("project", "neewer-home");
      invalidFile.set("channel", "ios-test");
      invalidFile.set("file", new Blob([Buffer.from("apk")]), "wrong.apk");
      response = await fetch(`${base}/api/v1/releases`, { method: "POST", headers, body: invalidFile });
      assert.equal(response.status, 400);

      response = await fetch(`${base}/api/v1/releases/latest?project=unknown`, { headers });
      assert.equal(response.status, 400);
    });
  });
});
