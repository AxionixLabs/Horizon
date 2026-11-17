import { assertActionNavigation } from "../helpers/dingtalk-navigation.js";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createRelayApplication } from "../../src/application.js";
import { createAiModule } from "../../src/ai/module.js";
import { AiSummaryGenerator } from "../../src/ai/summary.js";
import type { AiTextResult } from "../../src/ai/types.js";
import type { Config } from "../../src/config.js";
import type { DomainEvent } from "../../src/events/types.js";
import { createApplicationNotificationModule as createNotificationModule } from "../../src/notification-assembly.js";
import { InMemoryNotificationTaskRepository } from "../../src/notifications/repository.js";
import { CalendarProvider } from "../../src/reporting/calendar-provider.js";
import { CHINA_CALENDAR } from "../../src/reporting/calendar.js";
import { createQaReportModule } from "../../src/reporting/module.js";
import type { QaReportJob } from "../../src/reporting/service.js";
import { createWebTaskSyncModule } from "../../src/task-sync/module.js";
import { InMemoryWebTaskSyncRepository } from "../../src/task-sync/repository.js";
import { WebTaskSyncService } from "../../src/task-sync/service.js";
import { summarizeWebTasks } from "../../src/task-sync/insights.js";
import type { WebTaskBatch } from "../../src/task-sync/tasks.js";
import { summaryConfig } from "../helpers/ai-summary-fixture.js";
import { syncConfig, task } from "../helpers/web-task-fixture.js";

const config: Config = { host: "127.0.0.1", port: 0, dingTalkAccessToken: "main-token", dingTalkSecret: "main-secret", timeoutMs: 500,
  dingTalkApp: { accessToken: "app-token", secret: "app-secret" }, ai: summaryConfig,
  dingTalkWeb: { accessToken: "web-token", secret: "web-secret" },
  notificationQueue: { driver: "inline", name: "test", redisUrl: "redis://localhost:6379", attempts: 3, backoffMs: 1, workerConcurrency: 1 },
  storage: { driver: "memory", databaseUrl: "postgres://localhost/test" }, webTaskSync: syncConfig,
  qaReport: { enabled: true, baseUrl: "http://zentao.test/", token: "private-zentao-token", products: ["23"] } };

function generated(input: RequestInit | undefined) {
  const request = JSON.parse(String(input?.body));
  const facts = JSON.parse(request.input);
  return Response.json({ id: "generated-1", model: "qwen3.8-max", status: "completed", output: [
    { type: "message", role: "assistant", status: "completed", content: [{ type: "output_text",
      text: JSON.stringify({ items: [{ ref: facts.allowedRefs[0], text: "调整任务同步频率。" }] }) }] }] });
}

const httpInput = { method: "POST", url: new URL("http://localhost/"), headers: {}, body: {} };

describe("AI-enriched notifications", () => {
  for (const aiFails of [false, true]) it(`does not call QA AI without selected BUGs and reuses the frozen event on retry (${aiFails ? "provider unavailable" : "provider available"})`, async t => {
    t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-09-22T09:30:00Z") });
    t.mock.method(CalendarProvider.prototype, "forYear", async () => CHINA_CALENDAR);
    let aiCalls = 0;
    let deliveryFails = true;
    const messages: Array<{ at: unknown; markdown: { text: string } }> = [];
    t.mock.method(globalThis, "fetch", async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(String(input));
      if (url.hostname === "ai.example") {
        aiCalls++;
        return aiFails ? new Response("private model error", { status: 500 }) : generated(init);
      }
      if (url.hostname === "oapi.dingtalk.com") {
        assert.equal(url.searchParams.get("access_token"), "app-token");
        messages.push(JSON.parse(String(init?.body)));
        return deliveryFails ? new Response("unavailable", { status: 503 }) : Response.json({ errcode: 0 });
      }
      assert.equal(url.hostname, "zentao.test");
      return url.pathname.endsWith("/products")
        ? Response.json({ status: "success", products: [{ id: 23, name: "NEEWER Teleprompter" }] })
        : Response.json({ status: "success", bugs: [] });
    });
    let run!: (job: QaReportJob) => Promise<string>;
    const repository = new InMemoryNotificationTaskRepository();
    const app = createRelayApplication([createAiModule(config), createNotificationModule(config, repository),
      createQaReportModule(config, (_config, execute) => {
        run = execute;
        return { status: async () => ({ state: "running" }), close: async () => {} };
      })]);
    try {
      await app.initialize();
      const preview = await app.capabilities.invoke("reports.qa.preview", {});
      assert.equal(aiCalls, 0);
      assert.doesNotMatch(JSON.stringify(preview), /AI 摘要/);
      const aiPreview = await app.http.resolve("POST", "/api/v1/reports/qa/preview-ai")!.handle(httpInput);
      assert.equal(aiPreview.status, 200);
      assert.equal((aiPreview.body as { sendsMessage: boolean }).sendsMessage, false);
      assert.equal(messages.length, 0);
      // QA AI only rewrites selected BUGs; an empty collection has no model call.
      assert.equal(aiCalls, 0);
      const job: QaReportJob = { scheduledAt: Date.now(), attemptsMade: 0, maxAttempts: 3, async save(event) { this.event = event; } };
      await assert.rejects(run(job), /deliveries failed/);
      assert.equal(aiCalls, 0);
      assert.equal(job.event?.payload.aiSummary, undefined);
      const frozen = structuredClone(job.event);
      deliveryFails = false;
      assert.equal(await run({ ...job, event: frozen }), "queued");
      assert.equal(aiCalls, 0);
      assert.deepEqual(messages[0], messages[1]);
      assert.deepEqual(messages[1]!.at, { isAtAll: true });
      assert.match(messages[1]!.markdown.text, /Teleprompter/);
      assert.equal(messages[1]!.markdown.text.includes("AI 摘要"), false);
      const saved = await repository.query({ status: "sent" });
      assert.equal(saved[0]?.task.event.payload && (saved[0].task.event.payload as { aiSummary?: unknown }).aiSummary, undefined);
      const status = await app.capabilities.invoke("reports.qa.status", {}) as { aiSummaryEnabled: boolean };
      assert.equal(status.aiSummaryEnabled, true);
      t.mock.timers.setTime(new Date("2026-09-23T09:30:00Z").getTime());
      assert.equal(await run(job), "outside-delivery-window");
      assert.equal(aiCalls, 0);
    } finally { await app.dispose(); }
    assert.equal(app.http.resolve("POST", "/api/v1/reports/qa/preview-ai"), undefined);
  });

  it("persists Web summaries in the outbox, keeps previews separate and recovers after restart", async t => {
    let aiCalls = 0;
    let deliveryFails = true;
    let collectingFails = false;
    const messages: Array<{ at?: unknown; msgtype: string; actionCard: { text: string; btns: Array<{ title: string; actionURL: string }> } }> = [];
    t.mock.method(globalThis, "fetch", async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(String(input));
      if (url.hostname === "ai.example") { aiCalls++; return generated(init); }
      assert.equal(url.hostname, "oapi.dingtalk.com");
      assert.equal(url.searchParams.get("access_token"), "web-token");
      messages.push(JSON.parse(String(init?.body)));
      return deliveryFails ? new Response("unavailable", { status: 503 }) : Response.json({ errcode: 0 });
    });
    const repository = new InMemoryWebTaskSyncRepository();
    let tasks = [task("old")];
    const source = { collect: async () => { if (collectingFails) throw new Error("page unavailable"); return tasks; } };
    const app = createRelayApplication([createAiModule(config), createNotificationModule(config), createWebTaskSyncModule(config, repository, source)]);
    const generator = new AiSummaryGenerator(config.ai, async (input, signal) =>
      await app.capabilities.invoke("ai.text.generate", input, { signal }) as AiTextResult);
    const published: DomainEvent<WebTaskBatch>[] = [];
    const publish = async (event: DomainEvent<WebTaskBatch>) => { published.push(event); await app.events.publish(event); };
    const createService = () => new WebTaskSyncService(syncConfig, source, repository, publish,
      (batch, signal) => summarizeWebTasks(batch, generator, signal));
    const signal = new AbortController().signal;
    try {
      const plainPreview = await app.capabilities.invoke("sync.web-tasks.preview", {});
      assert.doesNotMatch(JSON.stringify(plainPreview), /AI 摘要/);
      assert.equal(aiCalls, 0);
      const preview = await app.http.resolve("POST", "/api/v1/sync/web-tasks/preview-ai")!.handle(httpInput);
      assert.equal(preview.status, 200);
      assert.equal((preview.body as { sendsMessage: boolean }).sendsMessage, false);
      assert.equal(messages.length, 0);
      assert.equal((await createService().status()).initialized, false);
      const service = createService();
      await service.poll(signal);
      assert.equal(aiCalls, 1); // Only the explicit preview generated a summary.
      tasks = [...tasks, { ...task("new"), requesters: [{ name: "需求同事" }], products: [{ name: "产品同事" }], developers: [{ name: "开发同事" }] }];
      await assert.rejects(service.poll(signal), /deliveries failed/);
      assert.equal(aiCalls, 2);
      assert.equal((await service.status()).pendingBatches, 1);
      deliveryFails = false;
      await createService().poll(signal);
      assert.equal(aiCalls, 2);
      assert.equal(published[0]?.id, published[1]?.id);
      assert.deepEqual(messages[0], messages[1]);
      assert.equal(messages[1]!.at, undefined);
      assert.equal(messages[1]!.msgtype, "actionCard");
      assert.equal(messages[1]!.actionCard.btns.length, 1);
      assertActionNavigation(messages[1]!.actionCard.btns[0]!, "查看任务表", published[0]!.payload.tableUrl, "workspace");
      assert.match(messages[1]!.actionCard.text, /AI 摘要/);
      assert.doesNotMatch(messages[1]!.actionCard.text, /内容：|\[查看任务表\]/);
      assert.match(messages[1]!.actionCard.text, /需求方：需求同事/);
      assert.match(messages[1]!.actionCard.text, /产品：产品同事/);
      assert.match(messages[1]!.actionCard.text, /开发：开发同事/);
      tasks = [tasks[0]!, { ...tasks[1]!, details: "更新同步内容", status: "进行中" }];
      await createService().poll(signal);
      assert.equal(aiCalls, 3);
      assert.match(messages.at(-1)!.actionCard.text, /已更新：需求内容、状态/);
      const before = await service.status();
      collectingFails = true;
      await assert.rejects(service.poll(signal), /page unavailable/);
      assert.deepEqual(await service.status(), before);
      assert.equal(aiCalls, 3);
      const failedPreview = await app.http.resolve("POST", "/api/v1/sync/web-tasks/preview-ai")!.handle(httpInput);
      assert.equal(failedPreview.status, 502);
    } finally { await app.dispose(); }
    assert.equal(app.http.resolve("POST", "/api/v1/sync/web-tasks/preview-ai"), undefined);
  });

  it("returns configuration errors for AI previews without making model requests", async () => {
    const app = createRelayApplication([createQaReportModule({ ...config, qaReport: undefined }),
      createWebTaskSyncModule({ ...config, webTaskSync: undefined })]);
    try {
      for (const path of ["/api/v1/reports/qa/preview-ai", "/api/v1/sync/web-tasks/preview-ai"]) {
        assert.equal((await app.http.resolve("POST", path)!.handle(httpInput)).status, 503);
      }
    } finally { await app.dispose(); }
  });
});
