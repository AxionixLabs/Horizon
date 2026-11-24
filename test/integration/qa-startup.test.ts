import assert from "node:assert/strict";
import { createServer as createTcpServer, type AddressInfo, type Socket } from "node:net";
import { get } from "node:http";
import { it } from "node:test";
import { createDefaultRelayApplication } from "../../src/application.js";
import type { Config } from "../../src/config.js";
import { createRelayServer } from "../helpers/authenticated-server.js";

it("serves HTTP and shuts down while real Redis connections and calendar requests never become ready", { timeout: 10_000 }, async (t) => {
  const sockets = new Set<Socket>();
  const unavailableRedis = createTcpServer((socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
  });
  await new Promise<void>((resolve) => unavailableRedis.listen(0, "127.0.0.1", resolve));
  t.after(async () => {
    for (const socket of sockets) socket.destroy();
    await new Promise<void>((resolve) => unavailableRedis.close(() => resolve()));
  });
  const request = globalThis.fetch;
  let pendingCalendars = 0;
  t.mock.method(globalThis, "fetch", async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    if (String(input).startsWith("http://127.0.0.1:")) return request(input, init);
    assert.ok(String(input).startsWith("https://raw.githubusercontent.com/NateScarlet/holiday-cn/"));
    pendingCalendars++;
    return new Promise<Response>((_resolve, reject) => {
      const abort = () => { pendingCalendars--; reject(init?.signal?.reason); };
      if (init?.signal?.aborted) abort();
      else init?.signal?.addEventListener("abort", abort, { once: true });
    });
  });
  t.mock.method(console, "error", () => {});
  const config: Config = {
    host: "127.0.0.1", port: 0, dingTalkAccessToken: "test", dingTalkSecret: "test", timeoutMs: 1000,
    dingTalkApp: { accessToken: "test-app", secret: "test-app" },
    notificationQueue: { driver: "redis", name: "startup-isolation", attempts: 3, backoffMs: 1000, workerConcurrency: 1,
      redisUrl: `redis://127.0.0.1:${(unavailableRedis.address() as AddressInfo).port}` },
    storage: { driver: "memory", databaseUrl: "postgres://unused/test" },
    qaReport: { enabled: true, baseUrl: "http://unused.test/", token: "test", products: ["19", "21", "18"],
      calendarCacheDir: ".artifacts/startup-isolation-no-cache" },
    zentaoStatistics: { enabled: true, webhookUrl: "https://connector.dingtalk.com/webhook/flow/test",
      connection: { baseUrl: "http://unused.test/", token: "test" }, groups: [{ name: "App", products: ["19"] }] },
  };
  const app = createDefaultRelayApplication(config);
  const server = createRelayServer(config, app);
  try {
    await app.initialize();
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    // OS-assigned local ports can appear on fetch's browser denylist; use an HTTP client without that browser restriction.
    const probe = (path: string) => new Promise<{ status: number; body: string }>((resolve, reject) => {
      get(base + path, response => {
        let body = "";
        response.setEncoding("utf8");
        response.on("data", (chunk: string) => { body += chunk; });
        response.on("end", () => resolve({ status: response.statusCode!, body }));
        response.on("error", reject);
      }).on("error", reject);
    });
    assert.equal((await probe("/health")).status, 200);
    assert.equal((await probe("/api/v1/test-runs")).status, 200);
    const response = await probe("/api/v1/reports/qa/status");
    const status = JSON.parse(response.body) as { running: boolean; scheduler: { state: string } };
    assert.equal(response.status, 200);
    assert.equal(status.running, false);
    assert.equal(status.scheduler.state, "starting");
    const statistics = JSON.parse((await probe("/api/v1/zentao-statistics/status")).body);
    assert.equal(statistics.scheduler.state, "starting");
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await app.dispose();
  }
  assert.equal(pendingCalendars, 0);
  assert.equal(app.http.resolve("GET", "/api/v1/reports/qa/status"), undefined);
});
