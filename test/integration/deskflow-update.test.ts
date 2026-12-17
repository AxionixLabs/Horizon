import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { afterEach, it } from "node:test";
import { createRelayApplication } from "../../src/application.js";
import type { Config } from "../../src/config.js";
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

it("serves an anonymous Iris update only after verifying intranet ZIP bytes and keeps the verified version on a bad refresh", async t => {
  const request = globalThis.fetch;
  const baseUrl = "http://files.test/origin/";
  const publicBaseUrl = "https://gateway.test/iris/releases/";
  const hash = (value: string) => createHash("sha256").update(value).digest("hex");
  const zip = "release bytes";
  let version = "0.2.6";
  let downloads = 0;
  let corrupt = false;
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  t.mock.method(globalThis, "fetch", async (input: URL) => {
    const base = baseUrl + version + "/";
    const file = "Iris-" + version + ".zip";
    const body = JSON.stringify({ updateAvailable: true, latestVersion: version, downloadUrl: file, sha256: hash(zip),
      size: zip.length, mandatory: false, releaseNotes: ["更新测试"] });
    if (String(input) === baseUrl + "latest.json") {
      return Response.json({ enabled: true, version, manifest: version + "/Version.json", metadataSha256: hash(body) });
    }
    if (String(input) === base + "Version.json") return new Response(body);
    assert.equal(String(input), base + file);
    downloads++;
    return new Response(corrupt ? "x".repeat(zip.length) : zip);
  });
  const application = createRelayApplication([createDeskflowUpdateModule({ baseUrl, publicBaseUrl, target: "latest" })]);
  await application.initialize();
  const server = createRelayServer(config, application).listen(0, "127.0.0.1");
  servers.push(server);
  await once(server, "listening");
  try {
    const origin = "http://127.0.0.1:" + (server.address() as AddressInfo).port;
    for (const path of ["/deskflow/Version", "/deskflow/Version?currentVersion=0.9",
      "/deskflow/Version?currentVersion=0.9.0&extra=true", "/deskflow/Version?currentVersion=0.9.0&currentVersion=0.8.0"]) {
      const rejected = await request(origin + path);
      assert.equal(rejected.status, 400);
      assert.equal(rejected.headers.get("cache-control"), "no-store");
    }
    assert.equal((await request(origin + "/deskflow/downloads/v0.2.6/Iris.zip")).status, 404);
    assert.equal((await request(origin + "/deskflow/version?currentVersion=0.2.5")).status, 404);
    const check = (current: string) => request(`${origin}/deskflow/Version?currentVersion=${current}`,
      { headers: { "x-forwarded-host": "untrusted.test" } });
    assert.deepEqual(await (await check("0.2.5")).json(), { updateAvailable: false, latestVersion: "0.2.5" });
    const response = await check("0.2.5");
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.deepEqual(await response.json(), { updateAvailable: true, latestVersion: "0.2.6",
      downloadUrl: publicBaseUrl + "0.2.6/Iris-0.2.6.zip",
      size: zip.length, sha256: hash(zip), mandatory: false, releaseNotes: ["更新测试"] });
    assert.deepEqual(await (await check("0.2.6")).json(), { updateAvailable: false, latestVersion: "0.2.6" });
    assert.equal(downloads, 1);
    version = "0.2.7";
    corrupt = true;
    t.mock.timers.tick(60_000);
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
