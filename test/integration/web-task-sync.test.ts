import { assertActionNavigation } from "../helpers/dingtalk-navigation.js";
import assert from "node:assert/strict";
import { setImmediate } from "node:timers/promises";
import { describe, it } from "node:test";
import { createRelayApplication } from "../../src/application.js";
import type { Config } from "../../src/config.js";
import { createEventHistoryModule } from "../../src/events/module.js";
import { InMemoryEventRepository } from "../../src/events/repository.js";
import { createApplicationNotificationModule as createNotificationModule } from "../../src/notification-assembly.js";
import { createWebTaskSyncModule } from "../../src/task-sync/module.js";
import { McpQueryError } from "../../src/task-sync/mcp.js";
import { InMemoryWebTaskSyncRepository } from "../../src/task-sync/repository.js";
import { WebTaskPoller } from "../../src/task-sync/scheduler.js";
import { syncConfig, task } from "../helpers/web-task-fixture.js";

const config: Config = {
  host: "127.0.0.1", port: 0, dingTalkAccessToken: "main-token", dingTalkSecret: "main-secret", timeoutMs: 1000,
  dingTalkApp: { accessToken: "app-token", secret: "app-secret" },
  dingTalkWeb: { accessToken: "web-token", secret: "web-secret" },
  notificationQueue: { driver: "inline", name: "test", redisUrl: "redis://localhost:6379", attempts: 3, backoffMs: 1, workerConcurrency: 1 },
  storage: { driver: "memory", databaseUrl: "postgres://localhost/test" }, webTaskSync: syncConfig,
};
const request = { method: "GET", url: new URL("http://localhost/"), headers: {}, body: {} };

describe("Web task sync lifecycle and notification routing", () => {
  it("previews without side effects, baselines, sends changes to AstraQA Web without @all and persists audit events", async (t) => {
    t.mock.timers.enable({ apis: ["Date", "setInterval"], now: new Date("2026-09-20T08:00:00Z") });
    const sent: any[] = [];
    t.mock.method(globalThis, "fetch", async (input: any, init: any) => {
      assert.equal(new URL(String(input)).searchParams.get("access_token"), "web-token");
      sent.push(JSON.parse(init.body));
      return Response.json({ errcode: 0 });
    });
    let tasks = [task("old")];
    let enriched = 0;
    const repository = new InMemoryWebTaskSyncRepository();
    const app = createRelayApplication([createEventHistoryModule(new InMemoryEventRepository()), createNotificationModule(config),
      createWebTaskSyncModule({ ...config, webTaskSync: { ...syncConfig, enabled: true } }, repository,
        { collect: async () => tasks, enrich: async values => { enriched++; return values.map(value => ({ ...value,
          requesters: [{ name: "需求同事" }], products: [{ name: "产品同事" }], developers: [{ name: "开发同事" }] })); } })]);
    try {
      const result = await app.http.resolve("GET", "/api/v1/sync/web-tasks/preview")!.handle(request);
      assert.equal(result.status, 200);
      assert.equal((result.body as any).sendsMessage, false);
      assert.equal((await app.capabilities.invoke("sync.web-tasks.status", {}) as any).initialized, false);
      await app.initialize();
      await setImmediate();
      assert.equal(sent.length, 0);
      assert.equal(enriched, 1); // Only preview resolves names; baseline does not.
      tasks = [task("old"), task("new")];
      t.mock.timers.tick(300_000);
      await setImmediate();
      assert.equal(sent.length, 1);
      assert.equal(sent[0].at, undefined);
      assert.equal(sent[0].msgtype, "actionCard");
      assert.equal(sent[0].actionCard.singleTitle, undefined);
      assert.equal(sent[0].actionCard.singleURL, undefined);
      assert.equal(sent[0].actionCard.btns.length, 1);
      assertActionNavigation(sent[0].actionCard.btns[0], "查看任务表",
        `https://alidocs.dingtalk.com/i/nodes/${syncConfig.baseId}?entrance=data&sheetId=${syncConfig.tableId}`, "workspace");
      assert.equal(sent[0].markdown, undefined);
      assert.match(sent[0].actionCard.text, /Web任务新增/);
      assert.match(sent[0].actionCard.text, /需求方：需求同事/);
      assert.match(sent[0].actionCard.text, /产品：产品同事/);
      assert.match(sent[0].actionCard.text, /开发：开发同事/);
      assert.doesNotMatch(sent[0].actionCard.text, /\[查看任务表\]/);
      tasks = [task("old"), { ...task("new"), details: "修改后的内容", status: "进行中" }];
      t.mock.timers.tick(300_000);
      await setImmediate();
      assert.equal(sent.length, 2);
      assert.equal(sent[1].msgtype, "actionCard");
      assert.equal(sent[1].actionCard.singleURL, undefined);
      assert.deepEqual(sent[1].actionCard.btns, sent[0].actionCard.btns);
      assert.match(sent[1].actionCard.text, /已更新：需求内容、状态/);
      t.mock.timers.tick(300_000);
      await setImmediate();
      assert.equal(sent.length, 2);
      const status = await app.capabilities.invoke("sync.web-tasks.status", {}) as any;
      assert.equal(status.knownTasks, 2);
      assert.equal(status.pendingBatches, 0);
      assert.equal(status.intervalMs, 300_000);
      assert.equal(status.atAll, false);
      assert.equal(status.channel, "dingtalk-astra-qa-web");
      assert.equal(status.robot, "AstraQA Web");
      assert.doesNotMatch(JSON.stringify(status), /private-key|main-token|web-token|web-secret|mcpUrl/);
      const history = await app.capabilities.invoke("audit.events.query", { type: "web_tasks", source: "dingtalk_table" }) as any[];
      assert.equal(history.length, 2);
    } finally { await app.dispose(); }
    assert.equal(app.http.resolve("GET", "/api/v1/sync/web-tasks/status"), undefined);
  });

  it("does not send Web notifications to another robot when the Web channel is missing", async t => {
    let sent = 0;
    t.mock.method(globalThis, "fetch", async () => { sent++; return Response.json({ errcode: 0 }); });
    const app = createRelayApplication([createNotificationModule({ ...config, dingTalkWeb: undefined })]);
    try {
      await assert.rejects(app.events.publish({ id: "web-missing-channel", type: "web_tasks", source: "dingtalk_table",
        dedupKey: "web-missing-channel", occurredAt: new Date().toISOString(), payload: {
          tasks: [task("new")], tableUrl: "https://table.test/", detectedAt: new Date().toISOString(),
        } }), /deliveries failed/);
      assert.equal(sent, 0);
    } finally { await app.dispose(); }
  });

  it("reports unconfigured status and safe preview errors", async () => {
    for (const settings of [undefined, syncConfig]) {
      const app = createRelayApplication([createWebTaskSyncModule({ ...config, webTaskSync: settings }, undefined,
        { collect: async () => { throw new McpQueryError("DingTalk MCP HTTP 401"); } })]);
      try {
        await app.initialize();
        const status = await app.http.resolve("GET", "/api/v1/sync/web-tasks/status")!.handle(request);
        assert.equal((status.body as any).running, false);
        const preview = await app.http.resolve("GET", "/api/v1/sync/web-tasks/preview")!.handle(request);
        assert.equal(preview.status, settings ? 502 : 503);
      } finally { await app.dispose(); }
    }
  });

  it("does not block startup, skips overlapping polls and aborts pending reads on shutdown", async (t) => {
    t.mock.timers.enable({ apis: ["setInterval"] });
    let polls = 0;
    let aborted = false;
    const app = createRelayApplication([createWebTaskSyncModule({ ...config, webTaskSync: { ...syncConfig, enabled: true } }, undefined,
      { collect: async signal => {
        polls++;
        return new Promise((_resolve, reject) => signal.addEventListener("abort", () => { aborted = true; reject(new Error("aborted")); }, { once: true }));
      } })]);
    await app.initialize();
    await setImmediate();
    t.mock.timers.tick(600_000);
    await setImmediate();
    assert.equal(polls, 1);
    await app.dispose();
    assert.equal(aborted, true);
  });

  it("recovers on the next interval and redacts unexpected errors", async (t) => {
    t.mock.timers.enable({ apis: ["setInterval"] });
    const errors: string[] = [];
    t.mock.method(console, "error", (value: string) => errors.push(value));
    let count = 0;
    const poller = new WebTaskPoller(async () => {
      count++;
      if (count === 1) throw new Error("private-key");
      if (count === 2) throw new McpQueryError("DingTalk MCP HTTP 503");
    }, 300_000);
    poller.start(); poller.start();
    await setImmediate();
    assert.doesNotMatch(JSON.stringify(poller.status()), /private-key/);
    t.mock.timers.tick(300_000);
    await setImmediate();
    assert.match(poller.status().lastError!, /503/);
    t.mock.timers.tick(300_000);
    await setImmediate();
    assert.equal(poller.status().lastError, undefined);
    assert.equal(count, 3);
    assert.equal(errors.length, 2);
    await poller.close();
    poller.start();
    assert.equal(poller.status().running, false);
  });
});
