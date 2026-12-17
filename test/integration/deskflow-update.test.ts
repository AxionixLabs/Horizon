import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { afterEach, it } from "node:test";
import { createRelayApplication } from "../../src/application.js";
import type { Config } from "../../src/config.js";
import type { DeskflowReleaseSource } from "../../src/deskflow-update/gitlab-client.js";
import { InvalidDeskflowManifest } from "../../src/deskflow-update/manifest.js";
import { createDeskflowUpdateModule } from "../../src/deskflow-update/module.js";
import { createRelayServer } from "../../src/server.js";

const config: Config = {
  host: "127.0.0.1", port: 0, dingTalkAccessToken: "token", dingTalkSecret: "secret", timeoutMs: 1_000,
  notificationQueue: { driver: "inline", name: "test", redisUrl: "redis://127.0.0.1:6379",
    attempts: 1, backoffMs: 1, workerConcurrency: 1 },
  storage: { driver: "memory", databaseUrl: "postgres://platform:platform@127.0.0.1:5432/platform" },
};

const servers: ReturnType<typeof createRelayServer>[] = [];
afterEach(async () => Promise.all(servers.splice(0).map(server => new Promise<void>(resolve => server.close(() => resolve())))));

const moduleConfig = { gitlabBaseUrl: "http://gitlab.test", projectPath: "toolbox/deskflow", token: "private-token",
  publicBaseUrl: "http://relay.test", timeoutMs: 5_000 };

it("serves the DeskFlow update contract with semantic comparison and no caching", async () => {
  const manifest = { latestVersion: "0.10.0", downloadUrl: "http://server.example/downloads/DeskFlow.zip",
    sha256: "a".repeat(64), size: 526_053, releaseNotes: ["修复已知问题"] };
  const source: DeskflowReleaseSource = { latest: async () => manifest,
    download: async () => ({ fileName: "DeskFlow.zip", size: 3,
      stream: (async function* () { yield Buffer.from("zip"); })() }) };
  const application = createRelayApplication([
    createDeskflowUpdateModule(moduleConfig, source),
  ]);
  await application.initialize();
  const server = createRelayServer(config, application).listen(0, "127.0.0.1");
  servers.push(server);
  await once(server, "listening");
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  const update = await fetch(`${base}/deskflow/Version?currentVersion=0.9.0`);
  assert.equal(update.status, 200);
  assert.equal(update.headers.get("cache-control"), "no-store");
  assert.deepEqual(await update.json(), { updateAvailable: true, ...manifest });

  const current = await fetch(`${base}/deskflow/Version?currentVersion=0.10.0`);
  assert.deepEqual(await current.json(), { updateAvailable: false, latestVersion: "0.10.0" });
  for (const path of ["/deskflow/Version", "/deskflow/Version?currentVersion=0.9",
    "/deskflow/Version?currentVersion=0.9.0&other=true", "/deskflow/Version?currentVersion=0.9.0&currentVersion=0.8.0"]) {
    const rejected = await fetch(base + path);
    assert.equal(rejected.status, 400);
    assert.equal(rejected.headers.get("cache-control"), "no-store");
  }
  assert.equal((await fetch(`${base}/deskflow/version?currentVersion=0.9.0`)).status, 404);

  const downloaded = await fetch(`${base}/deskflow/downloads/v0.10.0/DeskFlow.zip`);
  assert.equal(downloaded.status, 200);
  assert.equal(downloaded.headers.get("content-disposition"), "attachment; filename=\"DeskFlow.zip\"");
  assert.equal(await downloaded.text(), "zip");

  await application.dispose();
});

it("serves an anonymous Iris update only after verifying GitHub bytes and keeps the verified version on a bad refresh", async t => {
  const request = globalThis.fetch;
  const repository = "AxionixLabs/Iris";
  const hash = (value: string) => createHash("sha256").update(value).digest("hex");
  const zip = "release bytes";
  let version = "0.2.6";
  let downloads = 0;
  let corrupt = false;
  const legacy: DeskflowReleaseSource = {
    latest: async () => assert.fail("Invalid GitHub releases must not select GitLab"),
    download: async () => assert.fail("Unexpected legacy download"),
  };
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  t.mock.method(globalThis, "fetch", async (input: URL) => {
    const base = `https://github.com/${repository}/releases/download/v${version}/`;
    const file = "Iris-" + version + ".zip";
    const body = JSON.stringify({ updateAvailable: true, latestVersion: version, downloadUrl: file, sha256: hash(zip),
      size: zip.length, mandatory: false, releaseNotes: ["更新测试"] });
    if (String(input) === `https://api.github.com/repos/${repository}/releases/latest`) {
      return Response.json({ tag_name: "v" + version, draft: false, prerelease: false, assets: [
        { name: "Version.json", state: "uploaded", size: Buffer.byteLength(body), digest: "sha256:" + hash(body) },
        { name: file, state: "uploaded", size: zip.length, digest: "sha256:" + hash(zip), browser_download_url: base + file },
      ] });
    }
    if (String(input) === base + "Version.json") return new Response(body);
    assert.equal(String(input), base + file);
    downloads++;
    return new Response(corrupt ? "x".repeat(zip.length) : zip);
  });
  const application = createRelayApplication([createDeskflowUpdateModule({ iris: { repository, mode: "latest" } }, legacy)]);
  await application.initialize();
  const server = createRelayServer(config, application).listen(0, "127.0.0.1");
  servers.push(server);
  await once(server, "listening");
  try {
    const check = (current: string) => request(`http://127.0.0.1:${(server.address() as AddressInfo).port}/deskflow/Version?currentVersion=${current}`);
    assert.deepEqual(await (await check("0.2.5")).json(), { updateAvailable: false, latestVersion: "0.2.5" });
    const response = await check("0.2.5");
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.deepEqual(await response.json(), { updateAvailable: true, latestVersion: "0.2.6",
      downloadUrl: `https://github.com/${repository}/releases/download/v0.2.6/Iris-0.2.6.zip`,
      size: zip.length, sha256: hash(zip), mandatory: false, releaseNotes: ["更新测试"] });
    assert.deepEqual(await (await check("0.2.6")).json(), { updateAvailable: false, latestVersion: "0.2.6" });
    assert.equal(downloads, 1);
    version = "0.2.7";
    corrupt = true;
    t.mock.timers.tick(300_000);
    for (const delay of [0, 59_999]) {
      t.mock.timers.tick(delay);
      const previous = await check("0.2.5");
      assert.equal(previous.status, 200);
      assert.equal(previous.headers.get("cache-control"), "no-store");
      assert.match(await previous.text(), /"latestVersion":"0\.2\.6"/);
    }
    assert.equal(downloads, 2);
    corrupt = false;
    t.mock.timers.tick(1);
    assert.deepEqual(await (await check("0.2.6")).json(), { updateAvailable: false, latestVersion: "0.2.6" });
    const recovered = await check("0.2.6");
    assert.equal(recovered.status, 200);
    assert.match(await recovered.text(), /"latestVersion":"0\.2\.7"/);
    assert.equal(downloads, 3);
  } finally {
    await application.dispose();
  }
});

it("returns controlled unavailable and invalid-manifest errors", async () => {
  for (const [failure, expected] of [[new Error("private path"), "unavailable"],
    [new InvalidDeskflowManifest(), "invalid"]] as const) {
    const source: DeskflowReleaseSource = { latest: async () => { throw failure; }, download: async () => { throw failure; } };
    const application = createRelayApplication([createDeskflowUpdateModule(moduleConfig, source)]);
    await application.initialize();
    const route = application.http.resolve("GET", "/deskflow/Version")!;
    const response = await route.handle({ method: "GET", url: new URL("http://localhost/deskflow/Version?currentVersion=0.1.0"),
      headers: {}, body: {} });
    assert.equal(response.status, 503);
    assert.match(JSON.stringify(response.body), new RegExp(expected));
    assert.doesNotMatch(JSON.stringify(response.body), /private path/);
    const download = await application.http.resolve("GET", "/deskflow/downloads/v0.1.0/DeskFlow.zip")!
      .handle({ method: "GET", url: new URL("http://localhost/deskflow/downloads/v0.1.0/DeskFlow.zip"), headers: {}, body: {} });
    assert.equal(download.status, 503);
    await application.dispose();
  }
});
