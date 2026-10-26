import assert from "node:assert/strict";
import { it } from "node:test";
import { createRelayApplication } from "../../src/application.js";
import { createApplicationNotificationModule } from "../../src/notification-assembly.js";
import { createAiModule } from "../../src/ai/module.js";
import { createEventHistoryModule } from "../../src/events/module.js";
import { InMemoryEventRepository } from "../../src/events/repository.js";
import { InMemoryNotificationTaskRepository } from "../../src/notifications/repository.js";
import { createZentaoWebhookModule } from "../../src/zentao-webhook/module.js";
import { InMemoryZentaoWebhookRepository } from "../../src/zentao-webhook/repository.js";
import type { TaskCreatedPayload, TaskOpenedHook } from "../../src/zentao-webhook/task-payload.js";
import { taskConfig, taskHook, taskRequest } from "../helpers/zentao-task-fixture.js";
import { summaryConfig, summaryResult } from "../helpers/ai-summary-fixture.js";

it("accepts native task creation, summarizes in the background, records audit and delivers both channels with a frozen fallback", async t => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  for (const available of [true, false]) {
    let generations = 0;
    const sent: Array<{ target: string; body: any }> = [], upstream = taskRequest();
    const stub = t.mock.method(globalThis, "fetch", async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(String(input));
      if (url.hostname === "zentao.test") return upstream(input, init);
      sent.push({ target: url.hostname, body: JSON.parse(String(init?.body)) });
      if (url.hostname === "oapi.dingtalk.com") assert.equal(url.searchParams.get("access_token"), "test-robot-token");
      else assert.equal(url.hostname, "connector.dingtalk.com");
      return Response.json({ errcode: 0 });
    });
    const config = { ...taskConfig, ai: { ...summaryConfig, summaries: { ...summaryConfig.summaries, zentaoTask: true } } };
    const taskRepository = new InMemoryZentaoWebhookRepository<TaskCreatedPayload, TaskOpenedHook>();
    const tasks = new InMemoryNotificationTaskRepository();
    const app = createRelayApplication([createAiModule(config, [{ apiStyle: "responses", async generate() {
      generations++; if (!available) throw Error("PRIVATE upstream"); return summaryResult("summary", "接入设备并验证连接控制");
    } }]), createEventHistoryModule(new InMemoryEventRepository()), createApplicationNotificationModule(config, tasks),
      createZentaoWebhookModule(config, undefined, taskRepository)]);
    const call = (method: "GET" | "POST", path: string, body?: unknown) => app.http.resolve(method, new URL(path, "http://localhost").pathname)!.handle({ method,
      url: new URL(path, "http://localhost"), headers: {}, remoteAddress: "127.0.0.1", body });
    try {
      const status = await call("GET", "/api/v1/zentao-webhook/status");
      assert.equal((status.body as { taskSummaryEnabled: boolean }).taskSummaryEnabled, true);
      const accepted = await call("POST", "/webhook", taskHook);
      assert.equal(accepted.status, 202); assert.equal(generations, 0); assert.equal(sent.length, 0);
      const eventId = (accepted.body as { eventId: string }).eventId;
      await app.initialize();
      for (let i = 0; i < 100 && !(await taskRepository.read(eventId))?.publishedAt; i++) await new Promise(resolve => setImmediate(resolve));
      assert.equal(generations, 1); assert.equal(sent.length, 2);
      const card = sent.find(item => item.target === "oapi.dingtalk.com")!.body;
      assert.equal(card.actionCard.btns.length, 1); assert.equal(card.actionCard.singleURL, undefined); assert.equal(card.at?.isAtAll, undefined);
      const data = sent.find(item => item.target === "connector.dingtalk.com")!.body;
      assert.equal(data.eventType, "task.created"); assert.equal(data.projectId, 40); assert.equal(data.taskId, 932);
      assert.equal(data.creatorName, "测试员"); assert.equal(data.assigneeName, "王工");
      assert.equal(data.aiStatus, available ? "generated" : "unavailable");
      assert.equal((await tasks.query({ eventId })).filter(record => record.status === "sent").length, 2);
      assert((await call("GET", `/api/v1/zentao-webhook/events/${eventId}`)).body);
      assert.equal((await call("GET", "/api/v1/events?type=zentao_task_created")).status, 200);
      assert.equal(((await call("POST", "/webhook", taskHook)).body as { duplicate: boolean }).duplicate, true);
      assert.equal(((await call("POST", "/webhook", { ...taskHook, action: "finished" })).body as { ignored: boolean }).ignored, true);
      assert.equal(generations, 1);
    } finally { await app.dispose(); stub.mock.restore(); }
    assert.equal(app.http.resolve("POST", "/webhook"), undefined);
  }
});
