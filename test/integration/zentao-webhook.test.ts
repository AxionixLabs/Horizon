import assert from "node:assert/strict";
import { request } from "node:http";
import { it } from "node:test";
import { createRelayApplication } from "../../src/application.js";
import { createApplicationNotificationModule } from "../../src/notification-assembly.js";
import { createEventHistoryModule } from "../../src/events/module.js";
import { InMemoryEventRepository } from "../../src/events/repository.js";
import { InMemoryNotificationTaskRepository } from "../../src/notifications/repository.js";
import { createRelayServer } from "../../src/server.js";
import { createZentaoWebhookModule } from "../../src/zentao-webhook/module.js";
import { InMemoryZentaoWebhookRepository } from "../../src/zentao-webhook/repository.js";
import { webhookConfig, openedHook, zentaoWebhookRequest } from "../helpers/zentao-webhook-fixture.js";
import { assertActionNavigation } from "../helpers/dingtalk-navigation.js";
import { createAiModule } from "../../src/ai/module.js";
import { summaryConfig, summaryResult } from "../helpers/ai-summary-fixture.js";
import { AiSummaryGenerator } from "../../src/ai/summary.js";
import { createDefaultNotificationService } from "../../src/notification-assembly.js";
import { ZentaoWebhookService } from "../../src/zentao-webhook/service.js";
import { ZentaoClient } from "../../src/reporting/zentao.js";

it("generates BUG summaries through the shared AI capability in the background, without model calls from status or intake", async t => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  t.mock.method(globalThis, "fetch", zentaoWebhookRequest());
  let generations = 0;
  const config = { ...webhookConfig, ai: { ...summaryConfig, summaries: { ...summaryConfig.summaries, zentaoBugSummary: true } } };
  const repository = new InMemoryZentaoWebhookRepository();
  const app = createRelayApplication([createAiModule(config, [{ apiStyle: "responses", async generate() {
    generations++; return summaryResult("summary", "连接设备后切换页面会断连。");
  } }]), createZentaoWebhookModule(config, repository)]);
  try {
    const status = await app.http.resolve("GET", "/api/v1/zentao-webhook/status")!.handle({ method: "GET",
      url: new URL("http://localhost/api/v1/zentao-webhook/status"), headers: {}, body: undefined });
    assert.equal((status.body as { aiSummaryEnabled: boolean }).aiSummaryEnabled, true);
    assert.equal((status.body as { aiReviewEnabled: boolean }).aiReviewEnabled, false);
    const accepted = await app.http.resolve("POST", "/webhook")!.handle({ method: "POST", url: new URL("http://localhost/webhook"),
      headers: {}, remoteAddress: "127.0.0.1", body: openedHook });
    assert.equal(accepted.status, 202);
    assert.equal(generations, 0);
    await app.initialize();
    const eventId = (accepted.body as { eventId: string }).eventId;
    for (let i = 0; i < 100 && !(await repository.read(eventId))?.publishedAt; i++) await new Promise(resolve => setImmediate(resolve));
    assert.equal(generations, 1);
    assert.equal((await repository.read(eventId))?.frozen?.payload.aiSummary?.status, "generated");
  } finally { await app.dispose(); }
});

it("accepts native ZenTao HTTP callbacks, delivers only to the test robot and cleans up the producer", async t => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const messages: Array<Record<string, any>> = [];
  const upstream = zentaoWebhookRequest();
  t.mock.method(globalThis, "fetch", async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    if (url.hostname === "zentao.test") return upstream(input, init);
    assert.equal(url.hostname, "oapi.dingtalk.com");
    assert.equal(url.searchParams.get("access_token"), "test-robot-token");
    messages.push(JSON.parse(String(init?.body)));
    return Response.json({ errcode: 0 });
  });
  const repository = new InMemoryZentaoWebhookRepository();
  const tasks = new InMemoryNotificationTaskRepository();
  const app = createRelayApplication([createEventHistoryModule(new InMemoryEventRepository()),
    createApplicationNotificationModule(webhookConfig, tasks), createZentaoWebhookModule(webhookConfig, repository)]);
  const server = createRelayServer(webhookConfig, app);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as { port: number }).port;
  const call = (path: string, method = "GET", body?: unknown, headers: Record<string, string> = {}) => new Promise<{ status: number; body: any }>((resolve, reject) => {
    const req = request({ hostname: "127.0.0.1", port, path, method, headers: { "content-type": "application/json", ...headers } }, res => {
      let result = ""; res.setEncoding("utf8").on("data", chunk => { result += chunk; });
      res.on("end", () => resolve({ status: res.statusCode!, body: JSON.parse(result) }));
    });
    req.on("error", reject); req.end(body === undefined ? undefined : JSON.stringify(body));
  });
  try {
    await app.initialize();
    assert.equal((await call("/api/v1/zentao-webhook/status")).body.running, true);
    assert.equal((await call("/webhook", "POST", { text: "Only text is insufficient" })).status, 400);
    const edited = await call("/webhook", "POST", { ...openedHook, action: "edited", text: "优先级由P3改为P2" });
    assert.equal(edited.status, 202);
    assert.notEqual(edited.body.eventId, undefined);
    assert.equal((await call("/webhooks/zentao", "POST", openedHook)).status, 404);
    assert.equal((await call("/webhook", "POST", openedHook, { "x-gitlab-event": "Push Hook", "x-github-event": "push" })).status, 401);
    const accepted = await call("/webhook", "POST", openedHook);
    assert.equal(accepted.status, 202);
    assert.equal(messages.length, 0);
    const duplicate = await call("/webhook", "POST", openedHook);
    assert.equal(duplicate.body.eventId, accepted.body.eventId);
    assert.equal(duplicate.body.duplicate, true);
    t.mock.timers.tick(1000);
    for (let i = 0; i < 100 && !messages.length; i++) await new Promise(resolve => setImmediate(resolve));
    assert.equal(messages.length, 2);
    const updatedCard = messages.find(item => item.actionCard.text.includes("变更：优先级由P3改为P2"))!;
    assert(updatedCard);
    const card = messages.find(item => !item.actionCard.text.includes("变更：优先级由P3改为P2"))!;
    assert(card);
    assert.equal(card.msgtype, "actionCard");
    assert.equal(card.actionCard.btns.length, 1);
    assert.equal(card.actionCard.singleURL, undefined);
    assert.equal(card.at?.isAtAll, undefined);
    assertActionNavigation(card.actionCard.btns[0], "查看 BUG", "http://zentao.test/zentao/bug-view-42.html", "browser");
    assert.match(card.actionCard.text, /NEEWER Home[\s\S]*连接设备[\s\S]*切换页面[\s\S]*保持连接/);
    assert.match(card.actionCard.text, /优先级：P1 · 严重程度：2\n\n─+\n\n/);
    assert.match(card.actionCard.text, /保持连接\n\n─+\n\n创建人：测试员\n\n指派给：王工$/);
    assert.doesNotMatch(card.actionCard.text, /负责人|创建时间|wang|creator|<p>|<li>/);
    assert.doesNotMatch(card.actionCard.text, /untrusted/);
    assert.equal((await tasks.query({ eventId: accepted.body.eventId }))[0]?.status, "sent");
    assert.equal((await call("/api/v1/events?type=zentao_bug_created")).body.length, 1);
    assert.equal((await call("/api/v1/events?type=zentao_bug_updated")).body.length, 1);
    assert((await call(`/api/v1/zentao-webhook/events/${accepted.body.eventId}`)).body.publishedAt);
    assert.equal((await call(`/api/v1/zentao-webhook/events/${"0".repeat(64)}`)).status, 404);
  } finally {
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    await app.dispose();
  }
  assert.equal(app.http.resolve("POST", "/webhook"), undefined);
});

it("uses exact socket IPs, ignores forwarded headers, enforces configured tokens and sanitizes failures", async t => {
  const repository = new InMemoryZentaoWebhookRepository();
  const call = async (config = webhookConfig, headers = {}, remoteAddress = "203.0.113.4") => {
    const app = createRelayApplication([createZentaoWebhookModule(config, repository)]);
    try { return await app.http.resolve("POST", "/webhook")!.handle({ method: "POST", url: new URL("http://localhost/webhook"), headers, remoteAddress, body: openedHook }); }
    finally { await app.dispose(); }
  };
  assert.equal((await call()).status, 401);
  assert.equal((await call(webhookConfig, { "x-forwarded-for": "127.0.0.1" })).status, 401);
  assert.equal((await call(webhookConfig, {}, "::ffff:127.0.0.1")).status, 202);
  assert.equal((await call({ ...webhookConfig, zentaoWebhook: undefined })).status, 503);
  const token = "independent-source-token-32-characters";
  const secure = { ...webhookConfig, zentaoWebhook: { ...webhookConfig.zentaoWebhook!, token } };
  assert.equal((await call(secure, {}, "127.0.0.1")).status, 401);
  assert.equal((await call(secure, { authorization: "Bearer wrong" })).status, 401);
  assert.equal((await call(secure, { authorization: `Bearer ${token}` })).status, 202);
  t.mock.method(repository, "accept", async () => { throw new Error("PRIVATE database connection"); });
  const failure = await call(webhookConfig, {}, "127.0.0.1");
  assert.equal(failure.status, 503);
  assert.doesNotMatch(JSON.stringify(failure), /PRIVATE/);
  t.mock.method(repository, "pendingCount", async () => { throw new Error("PRIVATE"); });
  t.mock.method(repository, "read", async () => { throw new Error("PRIVATE"); });
  const app = createRelayApplication([createZentaoWebhookModule(webhookConfig, repository)]);
  for (const path of ["/api/v1/zentao-webhook/status", `/api/v1/zentao-webhook/events/${"a".repeat(64)}`]) {
    const response = await app.http.resolve("GET", path)!.handle({ method: "GET", url: new URL(path, "http://localhost"), headers: {}, body: undefined });
    assert.equal(response.status, 503);
    assert.doesNotMatch(JSON.stringify(response), /PRIVATE/);
  }
  await app.dispose();
});

it("delivers to the test robot and connector independently, reusing frozen JSON after one destination fails and the service restarts", async t => {
  const config = { ...webhookConfig, zentaoWebhook: { ...webhookConfig.zentaoWebhook!,
    connectorUrl: "https://connector.dingtalk.com/webhook/flow/private-key" } };
  for (const failure of ["robot", "connector"] as const) {
    let failing = true, reads = 0, generations = 0;
    const counts = { robot: 0, connector: 0 }, bodies: string[] = [];
    const stub = t.mock.method(globalThis, "fetch", async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(String(input)), target = url.hostname === "connector.dingtalk.com" ? "connector" : "robot";
      counts[target]++;
      if (target === "robot") {
        assert.equal(url.searchParams.get("access_token"), "test-robot-token");
        const card = JSON.parse(String(init?.body));
        assert.equal(card.at?.isAtAll, undefined);
        assert.match(card.actionCard.text, /AI 摘要[\s\S]*切换页面会断连/);
        assert.doesNotMatch(card.actionCard.text, /AI 检查建议|\[步骤\]|问题原文/);
      } else bodies.push(String(init?.body));
      return target === failure && failing ? new Response("PRIVATE upstream body", { status: 500 }) : Response.json({ errcode: 0 });
    });
    const repository = new InMemoryZentaoWebhookRepository(), tasks = new InMemoryNotificationTaskRepository();
    let notifications = createDefaultNotificationService(config, tasks);
    const generator = new AiSummaryGenerator({ ...summaryConfig, summaries: { ...summaryConfig.summaries, zentaoBugSummary: true } },
      async () => { generations++; return summaryResult("summary", "连接设备后切换页面会断连。"); });
    const producer = new ZentaoWebhookService(config.zentaoWebhook, repository, async event => { await notifications.handle(event); },
      () => { reads++; return new ZentaoClient(config.zentaoWebhook.connection, zentaoWebhookRequest()); }, generator);
    const { eventId } = await producer.accept({ bugId: 42 });
    try {
      await producer.drain(new AbortController().signal);
      const pending = (await repository.read(eventId))!;
      assert.equal(pending.attempts, 1);
      const records = await tasks.query({ eventId });
      assert.equal(records.length, 2);
      assert.equal(records.filter(item => item.status === "sent").length, 1);
      assert.equal(records.filter(item => item.status === "failed").length, 1);
      assert.doesNotMatch(JSON.stringify(records), /private-key|PRIVATE/);
      await notifications.close();
      notifications = createDefaultNotificationService(config, tasks);
      const restarted = new ZentaoWebhookService(config.zentaoWebhook, repository, async event => { await notifications.handle(event); },
        () => { throw new Error("frozen data must be reused"); });
      failing = false;
      await restarted.drain(new AbortController().signal, pending.nextAttemptAt! + 1);
      assert.equal(reads, 1);
      assert.equal(counts[failure], 2);
      assert.equal(counts[failure === "robot" ? "connector" : "robot"], 1);
      assert.equal((await tasks.query({ eventId })).filter(item => item.status === "sent").length, 2);
      assert(bodies.every(body => body === bodies[0]));
      const data = JSON.parse(bodies[0]!);
      assert.equal(data.eventId, eventId);
      assert.equal(data.creatorName, "测试员");
      assert.equal(data.assigneeName, "王工");
      assert.equal(data.aiStatus, "generated");
      assert.equal(data.aiSummaryText, "连接设备后切换页面会断连。");
      assert.equal(data.aiSuggestionsText, "");
      assert.equal(generations, 1);
      assert.equal((await restarted.accept({ bugId: 42 })).duplicate, true);
      await restarted.drain(new AbortController().signal, Date.now() + 100_000);
      assert.equal(counts.robot + counts.connector, 3);
    } finally { await notifications.close(); stub.mock.restore(); }
  }
  const app = createRelayApplication([createApplicationNotificationModule(config), createZentaoWebhookModule(config)]);
  try {
    const channels = await app.capabilities.invoke("notifications.channels.list", {}) as Array<{ name: string }>;
    assert(channels.some(item => item.name === "dingtalk-zentao-connector"));
    const status = await app.http.resolve("GET", "/api/v1/zentao-webhook/status")!.handle({ method: "GET",
      url: new URL("http://localhost/api/v1/zentao-webhook/status"), headers: {}, body: undefined });
    assert.equal((status.body as { connectorEnabled: boolean }).connectorEnabled, true);
    assert.doesNotMatch(JSON.stringify(status), /private-key|connector\.dingtalk\.com/);
  } finally { await app.dispose(); }
});
