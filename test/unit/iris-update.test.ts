import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setImmediate as flush } from "node:timers/promises";
import { it } from "node:test";
import { RelayRuntime } from "../../src/core/runtime.js";
import { loadDeskflowUpdateConfig } from "../../src/deskflow-update/config.js";
import type { DeskflowReleaseSource } from "../../src/deskflow-update/gitlab-client.js";
import { IrisGithubReleaseSource } from "../../src/deskflow-update/iris-release.js";
import { InvalidDeskflowManifest, parseDeskflowManifest } from "../../src/deskflow-update/manifest.js";
import { createDeskflowUpdateModule } from "../../src/deskflow-update/module.js";

const repository = "AxionixLabs/Iris";
const tag = "v0.2.6";
const zip = "Iris update contents";
const digest = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");
const metadata = {
  updateAvailable: true, latestVersion: "0.2.6", downloadUrl: "Iris-0.2.6-ab1234.zip",
  sha256: digest(zip), size: Buffer.byteLength(zip), mandatory: true, releaseNotes: ["Fix update"],
};
const base = `https://github.com/${repository}/releases/download/${tag}/`;
const asset = "https://release-assets.githubusercontent.com/download";
const repoApi = `https://api.github.com/repos/${repository}`;
const latestApi = repoApi + "/releases/latest";

function githubRelease(body: string | Buffer, version = metadata.latestVersion) {
  return {
    tag_name: "v" + version, draft: false, prerelease: false, assets: [
      { name: "Version.json", state: "uploaded", size: Buffer.byteLength(body), digest: "sha256:" + digest(body) },
      { name: metadata.downloadUrl, state: "uploaded", size: metadata.size, digest: "sha256:" + metadata.sha256,
        browser_download_url: `https://github.com/${repository}/releases/download/v${version}/${metadata.downloadUrl}` },
    ],
  };
}

function sourceFor(body: string | Buffer, request: typeof fetch, metadataSha256 = digest(body)) {
  return new IrisGithubReleaseSource({ repository, tag, mode: "published", metadataSha256 }, async (input, init) => {
    if (String(input) === repoApi + "/releases/tags/" + tag) return Response.json(githubRelease(body));
    return request(input, init);
  });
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
  let zipDownloads = 0;
  const source = new IrisGithubReleaseSource({ repository, mode: "latest" }, async input => {
    const body = JSON.stringify({ ...metadata, latestVersion: version });
    if (String(input) === latestApi) {
      discoveryCalls++;
      return Response.json(githubRelease(body, version));
    }
    const url = `https://github.com/${repository}/releases/download/v${version}/`;
    if (String(input) === url + metadata.downloadUrl) {
      zipDownloads++;
      return new Response(zip);
    }
    assert.equal(String(input), url + "Version.json");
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
  assert.equal(zipDownloads, 2);
  t.mock.timers.tick(5 * 60_000);
  await source.latest();
  assert.equal(discoveryCalls, 3);
  assert.equal(zipDownloads, 2);
});

it("treats no stable release separately from an invalid release or an upstream error", async () => {
  const config = { repository, mode: "latest" } as const;
  const empty = new IrisGithubReleaseSource(config, async input => {
    if (String(input) === latestApi) return new Response(null, { status: 404 });
    assert.equal(String(input), repoApi);
    return Response.json({ full_name: repository, private: false });
  });
  assert.equal(await empty.latest(), undefined);
  assert.equal(await empty.verifyRelease(), undefined);
  await assert.rejects(new IrisGithubReleaseSource(config, async () => new Response(null, { status: 429 })).latest(),
    /source is unavailable/);
  const body = JSON.stringify(metadata);
  const release = githubRelease(body);
  const [jsonAsset, zipAsset] = release.assets;
  for (const invalid of [
    { ...release, draft: true }, { ...release, prerelease: true }, { ...release, tag_name: "v0.2.6-debug" },
    { ...release, assets: [{ ...jsonAsset, state: "starter" }, zipAsset] },
    { ...release, assets: [{ ...jsonAsset, size: body.length + 1 }, zipAsset] },
    { ...release, assets: [jsonAsset, { ...zipAsset, digest: "sha256:" + digest("wrong ZIP") }] },
    { ...release, assets: [jsonAsset, { ...zipAsset, size: metadata.size + 1 }] },
    { ...release, assets: [jsonAsset, { ...zipAsset, browser_download_url: "https://other.test/iris.zip" }] },
  ]) {
    const source = new IrisGithubReleaseSource(config, async input => {
      if (String(input) === base + "Version.json") return new Response(body);
      assert.equal(String(input), latestApi);
      return Response.json(invalid);
    });
    await assert.rejects(source.latest(), InvalidDeskflowManifest);
  }
});

it("falls back to DeskFlow only when GitHub has no latest release", async (t) => {
  let githubStatus = 404;
  t.mock.timers.enable({ apis: ["Date"] });
  let repositoryVisible = true;
  t.mock.method(globalThis, "fetch", async (input: URL) => {
    if (String(input) === repoApi && repositoryVisible) return Response.json({ full_name: repository, private: false });
    return new Response(null, { status: githubStatus });
  });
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
    assert.deepEqual((await route.handle(request)).body, { updateAvailable: false, latestVersion: "0.2.4" });
    await flush();
    const result = await route.handle(request);
    assert.equal(result.status, 200);
    assert.deepEqual(result.body, { updateAvailable: true, latestVersion: "0.2.5",
      downloadUrl: "https://deskflow.test/DeskFlow.zip", sha256: digest(zip) });

    repositoryVisible = false;
    t.mock.timers.tick(5 * 60_000);
    const noUpdate = { updateAvailable: false, latestVersion: "0.2.4" };
    assert.deepEqual((await route.handle(request)).body, noUpdate);
    await flush();
    githubStatus = 503;
    t.mock.timers.tick(5 * 60_000);
    assert.deepEqual((await route.handle(request)).body, noUpdate);
    await flush();
    assert.deepEqual((await route.handle(request)).body, noUpdate);
    assert.equal(legacyCalls, 1);
  } finally {
    await app.dispose();
  }
});

function rangedSource(bytes: Buffer, serve: (range: string | null) => Response) {
  const info = { ...metadata, size: bytes.length, sha256: digest(bytes) };
  const body = JSON.stringify(info);
  const release = githubRelease(body);
  Object.assign(release.assets[1]!, { size: info.size, digest: "sha256:" + info.sha256 });
  return new IrisGithubReleaseSource({ repository, mode: "latest" }, async (input, init) => {
    if (String(input) === latestApi) return Response.json(release);
    if (String(input) === base + "Version.json") return new Response(body);
    if (String(input) === base + info.downloadUrl) return Response.redirect(asset);
    assert.equal(String(input), asset);
    return serve(new Headers(init?.headers).get("range"));
  });
}

it("hashes uneven ranges in order and retries only the truncated part", async () => {
  const bytes = Buffer.alloc(1024 * 1024 + 1);
  bytes[0] = 42;
  bytes[bytes.length - 1] = 7;
  const calls = new Map<number, number>();
  const source = rangedSource(bytes, range => {
    const [start, end] = range!.slice(6).split("-").map(Number) as [number, number];
    calls.set(start, (calls.get(start) ?? 0) + 1);
    const truncated = start === 0 && calls.get(start) === 1;
    return new Response(bytes.subarray(start, end + (truncated ? 0 : 1)), {
      status: 206, headers: { "content-range": "bytes " + start + "-" + end + "/" + bytes.length },
    });
  });
  assert.equal(await source.verifyRelease(), "0.2.6");
  assert.deepEqual([...calls.values()], [2, 1, 1, 1]);
});

it("rejects incorrect Content-Range and same-length corrupt segments", async () => {
  const bytes = Buffer.alloc(1024 * 1024);
  for (const wrongHeader of [true, false]) {
    const source = rangedSource(bytes, range => new Response(Buffer.alloc(bytes.length / 4, 1), {
      status: 206, headers: { "content-range": wrongHeader ? "bytes 1-2/3" : "bytes " + range!.slice(6) + "/" + bytes.length },
    }));
    await assert.rejects(source.latest(), InvalidDeskflowManifest);
    assert.equal(source.current().manifest, undefined);
  }
});

it("falls back to one verified stream when the server ignores ranges", async () => {
  const bytes = Buffer.alloc(1024 * 1024);
  let full = 0;
  const source = rangedSource(bytes, range => {
    if (range) return new Response("range ignored");
    full++;
    return new Response(bytes);
  });
  assert.equal(await source.verifyRelease(), "0.2.6");
  assert.equal(full, 1);
});

it("checks the actual ZIP in latest-mode preflight and rejects tampered bytes", async () => {
  const body = JSON.stringify(metadata);
  let bytes = zip;
  const source = new IrisGithubReleaseSource({ repository, mode: "latest" }, async input => {
    if (String(input) === latestApi) return Response.json(githubRelease(body));
    if (String(input) === base + "Version.json") return new Response(body);
    if (String(input) === base + metadata.downloadUrl) return Response.redirect(asset);
    assert.equal(String(input), asset);
    return new Response(bytes);
  });
  assert.equal(await source.verifyRelease(), "0.2.6");
  bytes = "x".repeat(zip.length);
  await assert.rejects(source.verifyRelease(), InvalidDeskflowManifest);
});

it("recovers from a transient discovery failure without a request stampede", async t => {
  t.mock.timers.enable({ apis: ["Date"] });
  let discoveryCalls = 0;
  const body = JSON.stringify(metadata);
  const source = new IrisGithubReleaseSource({ repository, mode: "latest" }, async input => {
    if (String(input) === base + metadata.downloadUrl) return new Response(zip);
    if (String(input) !== latestApi) return new Response(body);
    if (++discoveryCalls === 1) return new Response(null, { status: 503 });
    return Response.json(githubRelease(body));
  });
  await assert.rejects(source.latest());
  t.mock.timers.tick(59_999);
  await assert.rejects(source.latest());
  assert.equal(discoveryCalls, 1);
  t.mock.timers.tick(1);
  assert.equal((await source.latest())?.latestVersion, metadata.latestVersion);
  assert.equal(discoveryCalls, 2);
});

it("rejects a wrong, private or unidentifiable repository on a latest 404", async () => {
  for (const info of [{ full_name: "someone/else", private: false }, { full_name: repository, private: true }, {}]) {
    const source = new IrisGithubReleaseSource({ repository, mode: "latest" }, async input =>
      String(input) === latestApi ? new Response(null, { status: 404 }) : Response.json(info));
    await assert.rejects(source.latest(), /source is unavailable/);
  }
});

it("enforces the Windows package limit and rejects malformed UTF-8 even with a matching hash", async () => {
  const max = 512 * 1024 * 1024;
  assert.equal(parseDeskflowManifest({ latestVersion: metadata.latestVersion,
    downloadUrl: base + metadata.downloadUrl, sha256: metadata.sha256, size: max }).size, max);
  const tooLarge = JSON.stringify({ ...metadata, size: max + 1 });
  await assert.rejects(sourceFor(tooLarge, async () => new Response(tooLarge)).latest(), InvalidDeskflowManifest);
  const bytes = Buffer.from(JSON.stringify(metadata));
  bytes[bytes.indexOf("Fix")] = 0xff;
  await assert.rejects(sourceFor(bytes, async () => new Response(bytes)).latest(), InvalidDeskflowManifest);
});

it("answers immediately while concurrent clients share and reuse the verified package", async t => {
  const body = JSON.stringify(metadata);
  let markStarted!: () => void;
  let completeDownload!: (response: Response) => void;
  const started = new Promise<void>(resolve => { markStarted = resolve; });
  const archive = new Promise<Response>(resolve => { completeDownload = resolve; });
  let downloads = 0;
  t.mock.method(globalThis, "fetch", async (input: URL) => {
    if (String(input) === latestApi) return Response.json(githubRelease(body));
    if (String(input) === base + "Version.json") return new Response(body);
    assert.equal(String(input), base + metadata.downloadUrl);
    downloads++;
    markStarted();
    return archive;
  });
  const app = new RelayRuntime();
  app.register(createDeskflowUpdateModule(loadDeskflowUpdateConfig({})));
  await app.initialize();
  try {
    const url = new URL("http://localhost/deskflow/Version?currentVersion=0.2.5");
    const route = app.http.resolve("GET", url.pathname)!;
    const check = () => route.handle({ method: "GET", url, headers: {}, body: undefined });
    const noUpdate = { updateAvailable: false, latestVersion: "0.2.5" };
    const pending = await Promise.all(Array.from({ length: 100 }, check));
    for (const response of pending) {
      assert.equal(response.status, 200);
      assert.deepEqual(response.body, noUpdate);
    }
    await started;
    assert.deepEqual((await check()).body, noUpdate);
    completeDownload(new Response(zip));
    await flush();
    assert.deepEqual((await check()).body, { ...metadata, downloadUrl: base + metadata.downloadUrl });
    assert.equal(downloads, 1);
  } finally {
    await app.dispose();
  }
});

it("cancels a shared release check when the module is disposed", async t => {
  let signal: AbortSignal | undefined;
  t.mock.method(globalThis, "fetch", (_: URL, init: RequestInit) => {
    signal = init.signal!;
    return new Promise<Response>((_, reject) => {
      signal!.addEventListener("abort", () => reject(new Error("stopped")), { once: true });
    });
  });
  const app = new RelayRuntime();
  app.register(createDeskflowUpdateModule(loadDeskflowUpdateConfig({})));
  await app.initialize();
  const url = new URL("http://localhost/deskflow/Version?currentVersion=0.2.5");
  const result = app.http.resolve("GET", url.pathname)!.handle({ method: "GET", url, headers: {}, body: undefined });
  assert.equal(signal?.aborted, false);
  await app.dispose();
  assert.equal(signal?.aborted, true);
  assert.equal((await result).status, 200);
  assert.equal(app.http.resolve("GET", url.pathname), undefined);
});

it("reuses a verified ZIP across restarts only after validating current asset metadata", async t => {
  const directory = await mkdtemp(join(tmpdir(), "iris-receipt-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  let downloads = 0;
  let version = "0.2.6";
  const restart = () => new IrisGithubReleaseSource({ repository, mode: "latest" }, async input => {
    const body = JSON.stringify({ ...metadata, latestVersion: version });
    if (String(input) === latestApi) return Response.json(githubRelease(body, version));
    if (String(input).endsWith("Version.json")) return new Response(body);
    downloads++;
    return new Response(zip);
  }, directory);
  await restart().latest();
  assert.equal((await restart().latest())?.latestVersion, version);
  assert.equal(downloads, 1);
  version = "0.2.7";
  assert.equal((await restart().latest())?.latestVersion, version);
  assert.equal(downloads, 2);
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

it("requires the pinned release to be public, stable and match the locally configured digest", async () => {
  const body = JSON.stringify(metadata);
  const release = githubRelease(body);
  const config = { repository, mode: "published", tag, metadataSha256: digest(body) } as const;
  for (const result of [
    new Response(null, { status: 404 }), Response.json({ ...release, prerelease: true }),
    Response.json({ ...release, tag_name: "v0.2.7" }), Response.json(githubRelease(body + "\n")),
  ]) {
    const source = new IrisGithubReleaseSource(config, async input => {
      assert.equal(String(input), repoApi + "/releases/tags/" + tag);
      return result;
    });
    await assert.rejects(source.latest(), /manifest is invalid|source is unavailable/);
  }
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
