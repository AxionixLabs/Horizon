import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { it } from "node:test";
import { RelayRuntime } from "../../src/core/runtime.js";
import { loadDeskflowUpdateConfig } from "../../src/deskflow-update/config.js";
import type { DeskflowReleaseSource } from "../../src/deskflow-update/gitlab-client.js";
import { IrisGithubReleaseSource } from "../../src/deskflow-update/iris-release.js";
import { InvalidDeskflowManifest } from "../../src/deskflow-update/manifest.js";
import { createDeskflowUpdateModule } from "../../src/deskflow-update/module.js";

const repository = "AxionixLabs/Iris";
const tag = "v0.2.6";
const zip = "Iris update contents";
const digest = (value: string) => createHash("sha256").update(value).digest("hex");
const metadata = {
  updateAvailable: true, latestVersion: "0.2.6", downloadUrl: "Iris-0.2.6-ab1234.zip",
  sha256: digest(zip), size: Buffer.byteLength(zip), mandatory: true, releaseNotes: ["Fix update"],
};
const base = `https://github.com/${repository}/releases/download/${tag}/`;
const asset = "https://release-assets.githubusercontent.com/download";

function sourceFor(body: string, request: typeof fetch, metadataSha256 = digest(body)) {
  return new IrisGithubReleaseSource({ repository, tag, mode: "published", metadataSha256 }, request);
}

it("requires a fixed stable Iris release and pinned metadata, or an explicit pause", () => {
  const env = { IRIS_GITHUB_REPOSITORY: repository, IRIS_UPDATE_TARGET: tag, IRIS_UPDATE_METADATA_SHA256: "A".repeat(64) };
  assert.deepEqual(loadDeskflowUpdateConfig(env), { iris: { repository, tag, mode: "published", metadataSha256: "a".repeat(64) } });
  assert.throws(() => loadDeskflowUpdateConfig({ ...env, IRIS_UPDATE_TARGET: "latest" }), /IRIS_UPDATE_TARGET/);
  assert.throws(() => loadDeskflowUpdateConfig({ ...env, IRIS_UPDATE_METADATA_SHA256: "" }), /IRIS_UPDATE_METADATA_SHA256/);
  assert.deepEqual(loadDeskflowUpdateConfig({ IRIS_GITHUB_REPOSITORY: repository, IRIS_UPDATE_TARGET: "paused" }),
    { iris: { repository, mode: "paused" } });
});

it("verifies the final HTTPS download before activating a pinned release", async () => {
  const body = JSON.stringify(metadata);
  const request: typeof fetch = async (input, init) => {
    assert.equal(init?.redirect, "manual");
    switch (String(input)) {
      case base + "Version.json": return new Response(body);
      case base + metadata.downloadUrl: return Response.redirect(asset, 302);
      case asset: return new Response(zip);
      default: throw new Error("Unexpected request");
    }
  };
  const source = sourceFor(body, request);
  await source.verifyRelease();
  assert.deepEqual(await source.latest(), { latestVersion: "0.2.6", downloadUrl: base + metadata.downloadUrl,
    sha256: metadata.sha256, size: metadata.size, mandatory: true, releaseNotes: metadata.releaseNotes });
});

it("rejects missing, truncated, same-size tampered and insecure downloads", async () => {
  const body = JSON.stringify(metadata);
  for (const zipResponse of [
    new Response(null, { status: 404 }),
    new Response(zip.slice(1)),
    new Response("x".repeat(zip.length)),
    Response.redirect("http://release-assets.githubusercontent.com/download", 302),
  ]) {
    const source = sourceFor(body, async input => {
      if (String(input) === base + "Version.json") return new Response(body);
      assert.equal(String(input), base + metadata.downloadUrl);
      return zipResponse;
    });
    await assert.rejects(source.verifyRelease(), /manifest is invalid|source is unavailable/);
  }
});

it("rejects replaced metadata and installer fields for new releases", async () => {
  const body = JSON.stringify(metadata);
  const replaced = sourceFor(body, async () => new Response(body + "\n"));
  await assert.rejects(replaced.latest(), InvalidDeskflowManifest);
  const withInstaller = JSON.stringify({ ...metadata, installerFileName: "Iris.exe" });
  await assert.rejects(sourceFor(withInstaller, async () => new Response(withInstaller)).latest(), InvalidDeskflowManifest);
});

it("pauses new recommendations while keeping previously issued ZIP links usable", async () => {
  const source: DeskflowReleaseSource = {
    latest: async () => assert.fail("Pause must not query the legacy release source"),
    download: async () => ({ fileName: "DeskFlow.zip", size: 3,
      stream: (async function* () { yield Buffer.from("zip"); })() }),
  };
  const application = new RelayRuntime();
  application.register(createDeskflowUpdateModule({ iris: { repository, mode: "paused" } }, source));
  await application.initialize();
  try {
    const url = new URL("http://localhost/deskflow/Version?currentVersion=0.1.0");
    const request = { method: "GET" as const, url, headers: {}, body: {} };
    const route = application.http.resolve("GET", url.pathname)!;
    assert.deepEqual((await route.handle(request)).body, { updateAvailable: false, latestVersion: "0.1.0" });
    const downloadUrl = new URL("http://localhost/deskflow/downloads/v0.1.0/DeskFlow.zip");
    const download = await application.http.resolve("GET", downloadUrl.pathname)!.handle({ ...request, url: downloadUrl });
    assert.equal(download.status, 200);
  } finally {
    await application.dispose();
  }
});
