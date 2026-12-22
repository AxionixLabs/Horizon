import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createDefaultRelayApplication } from "../../src/application.js";
import type { RelayModule } from "../../src/core/module.js";
import { RelayRuntime } from "../../src/core/runtime.js";
import type { DomainEvent } from "../../src/events/types.js";

const config = {
  host: "127.0.0.1",
  port: 8000,
  dingTalkAccessToken: "token",
  dingTalkSecret: "SECsecret",
  timeoutMs: 1000,
  notificationQueue: { driver: "inline" as const, name: "test-notifications", redisUrl: "redis://127.0.0.1:6379",
    attempts: 2, backoffMs: 10, workerConcurrency: 1 },
  storage: { driver: "memory" as const, databaseUrl: "postgres://platform:platform@127.0.0.1:5432/platform" },
};

function testRunEvent(): DomainEvent {
  return {
    id: "event-1",
    type: "test_run",
    source: "jenkins",
    occurredAt: "2026-01-01T00:00:00Z",
    repository: "platform",
    branch: "main",
    commit: "abcdef12",
    dedupKey: "jenkins:test:horizon:1",
    payload: { passed: 10, failed: 1 },
  };
}

describe("Relay runtime", () => {
  it("hosts independent domain modules and their AI-facing capabilities", async () => {
    const received: string[] = [];
    const testingModule: RelayModule = {
      name: "test-management",
      register({ events, capabilities }) {
        const unsubscribe = events.subscribe("test_run", (event) => { received.push(event.id); });
        const unregister = capabilities.register({
          name: "tests.summary",
          description: "Summarize a test run.",
          access: "read",
          inputSchema: { type: "object" },
          execute: () => ({ passed: 10, failed: 1 }),
        });
        return () => { unsubscribe(); unregister(); };
      },
    };
    const runtime = new RelayRuntime().register(testingModule);

    await runtime.events.publish(testRunEvent());
    const summary = await runtime.capabilities.invoke("tests.summary", {});

    assert.deepEqual(runtime.listModules(), ["test-management"]);
    assert.deepEqual(received, ["event-1"]);
    assert.deepEqual(summary, { passed: 10, failed: 1 });
    assert.equal(runtime.capabilities.list()[0]?.access, "read");
    assert.deepEqual(runtime.events.status(), { published: 1, succeeded: 1, failed: 0, inFlight: 0,
      lastPublishedAt: runtime.events.status().lastPublishedAt });

    await runtime.dispose();
    await assert.rejects(runtime.capabilities.invoke("tests.summary", {}), /not registered/);
  });

  it("registers the default domain modules and their capabilities", async () => {
    const application = createDefaultRelayApplication(config);

    assert.deepEqual(application.listModules(), ["security", "event-history", "notifications", "ai", "ai-settings", "workflows", "pipeline-evidence", "management-ui", "phone-loans", "plants", "plants-climate", "plants-ai", "device-assets", "overtime", "overtime-reminders", "test-management", "test-platform", "task-assignment-notifications", "task-notifications", "test-reports", "publication-review", "qa-reports", "web-task-sync", "zentao-statistics", "zentao-webhook"]);
    assert.equal(application.http.resolve("POST", "/api/v1/releases"), undefined);
    for (const path of ["", "/latest", "/sample", "/sample/download"]) {
      assert.equal(application.http.resolve("GET", `/api/v1/releases${path}`), undefined);
    }
    const capabilities = application.capabilities.list().map((capability) => capability.name);
    assert(capabilities.includes("notifications.preview-push"));
    assert(capabilities.includes("notifications.queue.status"));
    assert(capabilities.includes("audit.events.query"));
    assert(capabilities.includes("tests.runs.ingest"));
    const preview = await application.capabilities.invoke("notifications.preview-push", {
      payload: { ref: "refs/heads/main", repository: { name: "horizon" }, commits: [] },
    }) as { markdown: string };
    assert.match(preview.markdown, /horizon/);
    const queue = await application.capabilities.invoke("notifications.queue.status", {}) as { ready: boolean };
    assert.equal(queue.ready, true);

    await application.dispose();
    assert.equal(application.http.resolve("GET", "/api/v1/test-runs"), undefined);
    assert.equal(application.http.resolve("GET", "/api/v1/notifications/queue"), undefined);
    assert.equal(application.http.resolve("GET", "/api/v1/releases"), undefined);
  });

  it("registers only the version route when intranet updates are configured", async () => {
    const disabled = createDefaultRelayApplication(config);
    assert.equal(disabled.http.resolve("GET", "/deskflow/Version"), undefined);
    await disabled.dispose();

    const enabled = createDefaultRelayApplication({ ...config,
      deskflowUpdate: { baseUrl: "http://files.test/releases/", publicBaseUrl: "http://gateway.test/iris/releases/", target: "latest" } });
    assert(enabled.listModules().includes("deskflow-update"));
    assert(enabled.http.resolve("GET", "/deskflow/Version"));
    assert(!enabled.http.resolve("GET", "/deskflow/downloads/v0.2.1/DeskFlow.zip"));
    await enabled.dispose();
  });

  it("rejects duplicate module and capability names", () => {
    const runtime = new RelayRuntime();
    const module: RelayModule = { name: "audit", register() {} };
    runtime.register(module);
    assert.throws(() => runtime.register(module), /already registered/);

    runtime.capabilities.register({
      name: "audit.query",
      description: "Query audit entries.",
      access: "read",
      inputSchema: { type: "object" },
      execute: () => [],
    });
    assert.throws(() => runtime.capabilities.register({
      name: "audit.query",
      description: "Duplicate.",
      access: "read",
      inputSchema: { type: "object" },
      execute: () => [],
    }), /already registered/);
  });

  it("runs every module cleanup even when one fails", async () => {
    const cleaned: string[] = [];
    const runtime = new RelayRuntime()
      .register({ name: "first", register: () => () => { cleaned.push("first"); } })
      .register({ name: "second", register: () => () => { throw new Error("cleanup failed"); } });

    await assert.rejects(runtime.dispose(), AggregateError);
    assert.deepEqual(cleaned, ["first"]);
    assert.deepEqual(runtime.listModules(), []);
  });

  it("rolls back registered modules when initialization fails", async () => {
    const cleaned: string[] = [];
    const runtime = new RelayRuntime()
      .register({ name: "first", register: () => () => { cleaned.push("first"); }, initialize: () => { throw new Error("startup failed"); } })
      .register({ name: "second", register: () => () => { cleaned.push("second"); } });

    await assert.rejects(runtime.initialize(), /startup failed/);
    assert.deepEqual(cleaned, ["second", "first"]);
    assert.deepEqual(runtime.listModules(), []);
  });

  it("drains producer modules before closing their downstream dependencies", async () => {
    const order: string[] = [];
    const runtime = new RelayRuntime()
      .register({ name: "notifications", register: () => () => { order.push("notifications"); } })
      .register({ name: "reports", register: () => async () => { await Promise.resolve(); order.push("reports"); } });
    await runtime.dispose();
    assert.deepEqual(order, ["reports", "notifications"]);
  });
});
