import assert from "node:assert/strict";
import { it } from "node:test";
import type { Config } from "../../src/config.js";
import { RelayRuntime } from "../../src/core/runtime.js";
import { createZentaoStatisticsModule } from "../../src/zentao-statistics/module.js";
import { InMemoryStatisticsRepository } from "../../src/zentao-statistics/repository.js";
import { statisticsConfig, statisticsRequest } from "../helpers/zentao-statistics-fixture.js";

const config: Config = {
  host: "127.0.0.1", port: 8000, dingTalkAccessToken: "test", dingTalkSecret: "test", timeoutMs: 1000,
  storage: { driver: "memory", databaseUrl: "postgres://unused/test" },
  notificationQueue: { driver: "inline", redisUrl: "redis://unused", name: "test", attempts: 3, backoffMs: 1000, workerConcurrency: 1 },
};
const read = async (app: RelayRuntime, path: string) => app.http.resolve("GET", path)!.handle({
  method: "GET", url: new URL(path, "http://localhost"), headers: {}, body: undefined,
});

it("exposes safe status and read-only previews, starts the daily producer and cleans up registrations", async t => {
  const h = statisticsRequest();
  t.mock.method(globalThis, "fetch", h.request);
  const repository = new InMemoryStatisticsRepository();
  let started = false, closed = false;
  const app = new RelayRuntime().register(createZentaoStatisticsModule({ ...config, zentaoStatistics: statisticsConfig }, repository,
    (_queue, process) => {
      started = true;
      void process(Number.NaN);
      return { status: async () => ({ state: "running" }), close: async () => { closed = true; } };
    }));
  await app.initialize();
  assert.equal(started, true);
  const status = await app.capabilities.invoke("zentao-statistics.status", {});
  assert.doesNotMatch(JSON.stringify(status), /private-token|test-flow/);
  assert.equal((await read(app, "/api/v1/zentao-statistics/status")).status, 200);
  const preview = await read(app, "/api/v1/zentao-statistics/preview");
  assert.equal(preview.status, 200);
  assert.match(JSON.stringify(preview.body), /"submitsToConnector":false/);
  await app.capabilities.invoke("zentao-statistics.preview", {});
  assert.equal(h.submitted.length, 0);
  t.mock.method(globalThis, "fetch", async () => { throw new Error("private URL and token"); });
  const failed = await read(app, "/api/v1/zentao-statistics/preview");
  assert.equal(failed.status, 502);
  assert.doesNotMatch(JSON.stringify(failed.body), /private/);
  await app.dispose();
  assert.equal(closed, true);
  assert.equal(app.http.resolve("GET", "/api/v1/zentao-statistics/status"), undefined);
});

it("keeps unconfigured status available without starting a producer", async () => {
  const app = new RelayRuntime().register(createZentaoStatisticsModule(config));
  await app.initialize();
  assert.match(JSON.stringify((await read(app, "/api/v1/zentao-statistics/status")).body), /"enabled":false/);
  assert.equal((await read(app, "/api/v1/zentao-statistics/preview")).status, 503);
  await assert.rejects(app.capabilities.invoke("zentao-statistics.preview", {}), /not configured/);
  await app.dispose();
});
