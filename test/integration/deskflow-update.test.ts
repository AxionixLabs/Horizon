import assert from "node:assert/strict";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { afterEach, it } from "node:test";
import { createRelayApplication } from "../../src/application.js";
import type { Config } from "../../src/config.js";
import type { DeskflowReleaseSource } from "../../src/deskflow-update/gitlab-client.js";
import { InvalidDeskflowManifest } from "../../src/deskflow-update/manifest.js";
import { createDeskflowUpdateModule } from "../../src/deskflow-update/module.js";
import { createRelayServer } from "../helpers/authenticated-server.js";

const config: Config = {
  host: "127.0.0.1", port: 0, dingTalkAccessToken: "token", dingTalkSecret: "secret", timeoutMs: 1_000,
  notificationQueue: { driver: "inline", name: "test", redisUrl: "redis://127.0.0.1:6379",
    attempts: 1, backoffMs: 1, workerConcurrency: 1 },
  storage: { driver: "memory", databaseUrl: "postgres://relayhub:relayhub@127.0.0.1:5432/relayhub" },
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
