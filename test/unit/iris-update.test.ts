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

it("defaults to the latest Iris release and supports an explicit pin or pause", () => {
  assert.deepEqual(loadDeskflowUpdateConfig({}), { iris: { repository, mode: "latest" } });
  assert.deepEqual(loadDeskflowUpdateConfig({ IRIS_UPDATE_TARGET: "latest" }), { iris: { repository, mode: "latest" } });
  const env = { IRIS_GITHUB_REPOSITORY: repository, IRIS_UPDATE_TARGET: tag, IRIS_UPDATE_METADATA_SHA256: "A".repeat(64) };
  assert.deepEqual(loadDeskflowUpdateConfig(env), { iris: { repository, tag, mode: "published", metadataSha256: "a".repeat(64) } });
  assert.throws(() => loadDeskflowUpdateConfig({ ...env, IRIS_UPDATE_TARGET: "latest" }), /IRIS_UPDATE_TARGET/);
  assert.throws(() => loadDeskflowUpdateConfig({ ...env, IRIS_UPDATE_METADATA_SHA256: "" }), /IRIS_UPDATE_METADATA_SHA256/);
  assert.deepEqual(loadDeskflowUpdateConfig({ IRIS_GITHUB_REPOSITORY: repository, IRIS_UPDATE_TARGET: "paused" }),
    { iris: { repository, mode: "paused" } });
});

it("refreshes the latest stable release after the cache expires and shares concurrent lookups", async (t) => {
  t.mock.timers.enable({ apis: ["Date"] });
  let version = "0.2.6";
  let discoveryCalls = 0;
  const source = new IrisGithubReleaseSource({ repository, mode: "latest" }, async input => {
    const body = JSON.stringify({ ...metadata, latestVersion: version });
    if (String(input) === `https://api.github.com/repos/${repository}/releases/latest`) {
      discoveryCalls++;
      return Response.json({ tag_name: "v" + version, draft: false, prerelease: false, assets: [
        { name: "Version.json", state: "uploaded", digest: "sha256:" + digest(body) },
        { name: metadata.downloadUrl, state: "uploaded", size: metadata.size, digest: "sha256:" + metadata.sha256 },
      ] });
    }
    assert.equal(String(input), `https://github.com/${repository}/releases/download/v${version}/Version.json`);
    return new Response(body);
  });
  assert.deepEqual((await Promise.all([source.latest(), source.latest()])).map(result => result?.latestVersion),
    ["0.2.6", "0.2.6"]);
  assert.equal(discoveryCalls, 1);
  version = "0.2.7";
  assert.equal((await source.latest())?.latestVersion, "0.2.6");
  t.mock.timers.tick(5 * 60_000);
  assert.equal((await source.latest())?.latestVersion, "0.2.7");
  assert.equal(discoveryCalls, 2);
});

it("treats no stable release separately from an invalid release or an upstream error", async () => {
  const config = { repository, mode: "latest" } as const;
  assert.equal(await new IrisGithubReleaseSource(config, async () => new Response(null, { status: 404 })).latest(), undefined);
  await assert.rejects(new IrisGithubReleaseSource(config, async () => new Response(null, { status: 429 })).latest(),
    /source is unavailable/);
  const body = JSON.stringify(metadata);
  for (const prerelease of [true, false]) {
    const source = new IrisGithubReleaseSource(config, async input => {
      if (String(input) === base + "Version.json") return new Response(body);
      return Response.json({ tag_name: tag, draft: false, prerelease, assets: [
        { name: "Version.json", state: "uploaded", digest: "sha256:" + digest(body) },
        { name: metadata.downloadUrl, state: "uploaded", size: metadata.size, digest: "sha256:" + digest("wrong ZIP") },
      ] });
    });
    await assert.rejects(source.latest(), InvalidDeskflowManifest);
  }
});

it("falls back to DeskFlow only when GitHub has no latest release", async (t) => {
  let githubStatus = 404;
  t.mock.timers.enable({ apis: ["Date"] });
  t.mock.method(globalThis, "fetch", async () => new Response(null, { status: githubStatus }));
  let legacyCalls = 0;
  const legacySource: DeskflowReleaseSource = {
    latest: async () => {
      legacyCalls++;
      return { latestVersion: "0.2.5", downloadUrl: "https://deskflow.test/DeskFlow.zip", sha256: digest(zip) };
    },
    download: async () => assert.fail("The version route does not download the ZIP"),
  };
  const app = new RelayRuntime();
  app.register(createDeskflowUpdateModule(loadDeskflowUpdateConfig({}), legacySource));
  await app.initialize();
  try {
    const url = new URL("http://localhost/deskflow/Version?currentVersion=0.2.4");
    const route = app.http.resolve("GET", url.pathname)!;
    const request = { method: "GET" as const, url, headers: {}, body: undefined };
    const result = await route.handle(request);
    assert.equal(result.status, 200);
    assert.deepEqual(result.body, { updateAvailable: true, latestVersion: "0.2.5",
      downloadUrl: "https://deskflow.test/DeskFlow.zip", sha256: digest(zip) });

    githubStatus = 503;
    t.mock.timers.tick(5 * 60_000);
    assert.equal((await route.handle(request)).status, 503);
    assert.equal(legacyCalls, 1);
  } finally {
    await app.dispose();
  }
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
