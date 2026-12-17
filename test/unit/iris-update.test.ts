import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setImmediate as flush } from "node:timers/promises";
import { it } from "node:test";
import { RelayRuntime } from "../../src/core/runtime.js";
import { loadDeskflowUpdateConfig } from "../../src/deskflow-update/config.js";
import { IrisReleaseSource } from "../../src/deskflow-update/iris-release.js";
import { InvalidDeskflowManifest, parseDeskflowManifest } from "../../src/deskflow-update/manifest.js";
import { createDeskflowUpdateModule } from "../../src/deskflow-update/module.js";

const config = loadDeskflowUpdateConfig({});
const zip = "Iris update contents";
const digest = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");
const metadata = {
  updateAvailable: true, latestVersion: "0.2.6", downloadUrl: "Iris-0.2.6-ab1234.zip",
  sha256: digest(zip), size: Buffer.byteLength(zip), mandatory: true, releaseNotes: ["Fix update"],
};
const base = config.baseUrl + "0.2.6/";
const publicBase = config.publicBaseUrl + "0.2.6/";
const latestApi = config.baseUrl + "latest.json";

function pointer(body: string | Buffer, version = metadata.latestVersion) {
  return { enabled: true, version, manifest: version + "/Version.json", metadataSha256: digest(body) };
}

function sourceFor(body: string | Buffer, request: typeof fetch) {
  return new IrisReleaseSource(loadDeskflowUpdateConfig({
    IRIS_UPDATE_TARGET: "v0.2.6", IRIS_UPDATE_METADATA_SHA256: digest(body),
  }), request);
}

it("rejects malformed pointers, external sources, redirects and bad digests", async () => {
  const body = JSON.stringify(metadata);
  const good = pointer(body);
  for (const invalid of [null, {}, { ...good, enabled: "true" }, { ...good, version: "0.2.6-debug" },
    { ...good, manifest: "https://other.test/Version.json" }, { ...good, manifest: "../Version.json" },
    { ...good, metadataSha256: digest("changed") }, { ...good, metadataSha256: "bad" }]) {
    const source = new IrisReleaseSource(config, async (url, init) => {
      assert.equal(init?.redirect, "error");
      if (String(url) === latestApi) return Response.json(invalid);
      assert.equal(String(url), base + "Version.json");
      return new Response(body);
    });
    await assert.rejects(source.latest(), InvalidDeskflowManifest);
  }
  for (const status of [302, 404, 503]) {
    const source = new IrisReleaseSource(config, async () => new Response(null, { status }));
    await assert.rejects(source.latest());
    assert.equal(source.current(), undefined);
  }
});

it("pauses through either configuration or the release pointer", async t => {
  const paused = new IrisReleaseSource({ ...config, target: "paused" }, async () => assert.fail());
  assert.equal(await paused.latest(), undefined);
  t.mock.timers.enable({ apis: ["Date"] });
  let enabled = true;
  const body = JSON.stringify(metadata);
  const source = new IrisReleaseSource(config, async url => {
    if (String(url) === latestApi) return Response.json(enabled ? pointer(body) : { enabled });
    return new Response(String(url).endsWith(".zip") ? zip : body);
  });
  assert.equal((await source.latest())?.latestVersion, metadata.latestVersion);
  enabled = false;
  t.mock.timers.tick(60_000);
  assert.equal(await source.latest(), undefined);
  assert.equal(source.current(), undefined);
});

it("checks a fixed release without querying latest or trusting replaced files", async () => {
  const body = JSON.stringify(metadata);
  for (const [json, archive] of [[body + " ", zip], [body, zip.slice(1)], [body, "x".repeat(zip.length)]]) {
    const source = sourceFor(body, async url => {
      if (String(url) === base + "Version.json") return new Response(json);
      assert.equal(String(url), base + metadata.downloadUrl);
      return new Response(archive);
    });
    await assert.rejects(source.latest(), InvalidDeskflowManifest);
  }
  const fixed = sourceFor(body, async url => new Response(String(url) === base + "Version.json" ? body : zip));
  assert.equal((await fixed.latest())?.downloadUrl, publicBase + metadata.downloadUrl);
});

function rangedSource(bytes: Buffer, serve: (range: string | null) => Response) {
  const info = { ...metadata, size: bytes.length, sha256: digest(bytes) };
  const body = JSON.stringify(info);
  return new IrisReleaseSource(config, async (input, init) => {
    if (String(input) === latestApi) return Response.json(pointer(body));
    if (String(input) === base + "Version.json") return new Response(body);
    assert.equal(String(input), base + info.downloadUrl);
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
    assert.equal(source.current(), undefined);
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

it("recovers from a transient discovery failure without a request stampede", async t => {
  t.mock.timers.enable({ apis: ["Date"] });
  let discoveryCalls = 0;
  const body = JSON.stringify(metadata);
  const source = new IrisReleaseSource(config, async input => {
    if (String(input) === base + metadata.downloadUrl) return new Response(zip);
    if (String(input) !== latestApi) return new Response(body);
    if (++discoveryCalls === 1) return new Response(null, { status: 503 });
    return Response.json(pointer(body));
  });
  await assert.rejects(source.latest());
  t.mock.timers.tick(59_999);
  await assert.rejects(source.latest());
  assert.equal(discoveryCalls, 1);
  t.mock.timers.tick(1);
  assert.equal((await source.latest())?.latestVersion, metadata.latestVersion);
  assert.equal(discoveryCalls, 2);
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
    if (String(input) === latestApi) return Response.json(pointer(body));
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
    assert.deepEqual((await check()).body, { ...metadata, downloadUrl: publicBase + metadata.downloadUrl });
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
  const restart = () => new IrisReleaseSource(config, async input => {
    const body = JSON.stringify({ ...metadata, latestVersion: version });
    if (String(input) === latestApi) return Response.json(pointer(body, version));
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
