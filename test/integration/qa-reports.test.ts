import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createDefaultRelayApplication, createRelayApplication } from "../../src/application.js";
import type { Config } from "../../src/config.js";
import { createQaReportModule } from "../../src/reporting/module.js";
import { buildDigest, type QaDigest } from "../../src/reporting/digest.js";
import { QaReportService } from "../../src/reporting/service.js";
import type { DomainEvent } from "../../src/events/types.js";

const current = new Date("2026-09-18T09:30:00Z");
const config: Config = {
  host: "127.0.0.1", port: 8000, dingTalkAccessToken: "main-token", dingTalkSecret: "main-secret", timeoutMs: 1000,
  dingTalkApp: { accessToken: "app-token", secret: "app-secret" },
  dingTalkWeb: { accessToken: "web-token", secret: "web-secret" },
  notificationQueue: { driver: "inline", name: "test", redisUrl: "redis://localhost:6379", attempts: 3, backoffMs: 1, workerConcurrency: 1 },
  storage: { driver: "memory", databaseUrl: "postgres://localhost/test" },
  qaReport: { enabled: false, baseUrl: "http://zentao.test/", token: "zentao-token", products: ["Studio", "NCC", "Neewer Home", "NEEWER Teleprompter"] },
};

describe("QA report integration", () => {
  it("previews all four products including Teleprompter, then routes only the digest to the App robot with @all", async (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: current });
    const sent: Array<{ token: string | null; body: any }> = [];
    t.mock.method(globalThis, "fetch", async (input: any, init: any) => {
      const url = new URL(String(input));
      if (url.host === "oapi.dingtalk.com") {
        sent.push({ token: url.searchParams.get("access_token"), body: JSON.parse(init.body) });
        return Response.json({ errcode: 0 });
      }
      if (url.pathname.endsWith("/products")) return Response.json({ status: "success", products: [
        { id: 1, name: "Studio" }, { id: 2, name: "NCC" }, { id: 3, name: "Neewer Home" }, { id: 23, name: "NEEWER Teleprompter" },
      ] });
      return Response.json({ status: "success", bugs: [] });
    });
    const app = createDefaultRelayApplication(config);
    await app.initialize();
    try {
      const route = app.http.resolve("GET", "/api/v1/reports/qa/preview")!;
      const result = await route.handle({ method: "GET", url: new URL("http://localhost/api/v1/reports/qa/preview"), headers: {}, body: {} });
      assert.equal(result.status, 200);
      const preview = result.body as { digest: QaDigest; sendsMessage: boolean };
      assert.equal(preview.sendsMessage, false);
      assert.equal(preview.digest.products.length, 4);
      assert.equal(preview.digest.products[3]?.name, "NEEWER Teleprompter");
      assert.equal(sent.length, 0);
      const event = new QaReportService(config.qaReport!).event(preview.digest);
      await app.events.publish(event);
      await app.events.publish(event);
      assert.equal(sent.length, 1);
      assert.equal(sent[0]!.token, "app-token");
      assert.equal(sent[0]!.body.msgtype, "markdown");
      assert.deepEqual(sent[0]!.body.at, { isAtAll: true });
      assert.match(sent[0]!.body.markdown.text, /Studio/);
      assert.match(sent[0]!.body.markdown.text, /NEEWER Teleprompter/);
      const history = await app.capabilities.invoke("audit.events.query", { type: "qa_digest", source: "zentao" }) as DomainEvent[];
      assert.equal(history.length, 1);
      const status = await app.capabilities.invoke("reports.qa.status", {});
      assert.doesNotMatch(JSON.stringify(status), /zentao-token|app-token|secret/);
      assert.deepEqual(await app.capabilities.invoke("notifications.channels.list", {}), [
        { name: "dingtalk" }, { name: "dingtalk-astra-qa-app" }, { name: "dingtalk-astra-qa-web" },
      ]);
      await app.events.publish({ id: "push", source: "gitlab", type: "push", occurredAt: current.toISOString(), dedupKey: "push",
        payload: { ref: "refs/heads/main", repository: { name: "relayhub" }, commits: [] } });
      assert.equal(sent[1]?.token, "main-token");
      assert.equal(sent[1]?.body.at, undefined);
      // A delayed/retried report must never @all on the following day.
      t.mock.timers.setTime(new Date("2026-09-19T09:30:00Z").getTime());
      await app.events.publish({ ...event, dedupKey: "delayed-report" });
      assert.equal(sent.length, 2);
    } finally { await app.dispose(); }
    assert.equal(app.http.resolve("GET", "/api/v1/reports/qa/preview"), undefined);
  });

  it("reports missing configuration and upstream failures without returning invented statistics", async (t) => {
    const app = createDefaultRelayApplication({ ...config, qaReport: undefined });
    try {
      const result = await app.http.resolve("GET", "/api/v1/reports/qa/preview")!.handle({
        method: "GET", url: new URL("http://localhost/"), headers: {}, body: {},
      });
      assert.equal(result.status, 503);
      const status = await app.http.resolve("GET", "/api/v1/reports/qa/status")!.handle({
        method: "GET", url: new URL("http://localhost/"), headers: {}, body: {},
      });
      assert.equal((status.body as any).configured, false);
    } finally { await app.dispose(); }
    t.mock.method(globalThis, "fetch", async () => new Response("private upstream message", { status: 401 }));
    const failing = createDefaultRelayApplication(config);
    try {
      const result = await failing.http.resolve("GET", "/api/v1/reports/qa/preview")!.handle({
        method: "GET", url: new URL("http://localhost/"), headers: {}, body: {},
      });
      assert.equal(result.status, 502);
      assert.deepEqual(result.body, { error: "QA report preview unavailable" });
    } finally { await failing.dispose(); }
  });

  it("starts and stops the reporting scheduler through the module lifecycle", async (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: current });
    t.mock.method(globalThis, "fetch", async (input: any) => Response.json(String(input).includes("/products?")
      ? { status: "success", products: [{ id: 1, name: "Studio" }, { id: 2, name: "NCC" }, { id: 3, name: "Neewer Home" }, { id: 23, name: "NEEWER Teleprompter" }] }
      : { status: "success", bugs: [] }));
    let stopped = false;
    let collected: Promise<string>;
    const received: DomainEvent[] = [];
    const app = createRelayApplication([createQaReportModule({ ...config, qaReport: { ...config.qaReport!, enabled: true } },
      (_queueConfig, run) => {
        collected = run({ scheduledAt: current.getTime(), attemptsMade: 0, maxAttempts: 3, save: async () => {} });
        return { status: async () => ({ state: "running" }), close: async () => { stopped = true; } };
      })]);
    app.events.subscribe("qa_digest", (event) => { received.push(event); });
    await app.initialize();
    assert.equal(await collected!, "queued");
    assert.equal(received.length, 1);
    assert.equal((await app.capabilities.invoke("reports.qa.status", {}) as any).running, true);
    await app.dispose();
    assert.equal(stopped, true);
  });
});
