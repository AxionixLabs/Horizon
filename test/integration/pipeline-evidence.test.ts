import assert from "node:assert/strict";
import { request } from "node:http";
import { describe, it } from "node:test";
import { createRelayApplication } from "../../src/application.js";
import { createAiModule } from "../../src/ai/module.js";
import type { Config } from "../../src/config.js";
import { createApplicationNotificationModule as createNotificationModule } from "../../src/notification-assembly.js";
import { InMemoryNotificationTaskRepository } from "../../src/notifications/repository.js";
import { createPipelineEvidenceModule } from "../../src/pipeline/module.js";
import { InMemoryPipelineRepository } from "../../src/pipeline/repository.js";
import { createRelayServer } from "../helpers/authenticated-server.js";
import { summaryConfig } from "../helpers/ai-summary-fixture.js";
import { failureEvidence, pipelineHook, project } from "../helpers/pipeline-fixture.js";

const token = "test-evidence-token-32-characters-long";
const config: Config = { host: "127.0.0.1", port: 0, dingTalkAccessToken: "main-token", dingTalkSecret: "main-secret", timeoutMs: 500,
  ai: { ...summaryConfig, summaries: { ...summaryConfig.summaries, pipelineFailure: true } },
  pipelineEvidence: { token, projects: [project], waitMs: 30000 },
  notificationQueue: { driver: "inline", name: "test", redisUrl: "redis://localhost:6379", attempts: 3, backoffMs: 1, workerConcurrency: 1 },
  storage: { driver: "memory", databaseUrl: "postgres://localhost/test" } };

describe("pipeline evidence integration", () => {
  it("authenticates evidence, joins it with a native HTTP webhook, sends one AstraQA message without mentions and cleans up", async t => {
    t.mock.timers.enable({ apis: ["setInterval"] });
    const messages: Array<{ at?: { isAtAll: boolean }; actionCard?: unknown }> = [];
    let aiCalls = 0;
    t.mock.method(globalThis, "fetch", async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(String(input));
      if (url.hostname === "ai.example") {
        aiCalls++;
        return Response.json({ id: "summary", model: "qwen3.8-max", status: "completed", output: [
          { type: "message", role: "assistant", status: "completed", content: [{ type: "output_text",
            text: JSON.stringify({ items: [{ ref: "job:12", text: "建议检查新版本健康检查响应。" }] }) }] }] });
      }
      assert.equal(url.hostname, "oapi.dingtalk.com");
      assert.equal(url.searchParams.get("access_token"), "main-token");
      messages.push(JSON.parse(String(init?.body)));
      return Response.json({ errcode: 0 });
    });
    const repository = new InMemoryPipelineRepository();
    const tasks = new InMemoryNotificationTaskRepository();
    const app = createRelayApplication([createAiModule(config), createNotificationModule(config, tasks), createPipelineEvidenceModule(config, repository)]);
    const server = createRelayServer(config, app);
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as { port: number }).port;
    const call = (path: string, method = "GET", body?: unknown, headers: Record<string, string> = {}) =>
      new Promise<{ status: number; body: any }>((resolve, reject) => {
        const req = request({ hostname: "127.0.0.1", port, path, method, headers: { "content-type": "application/json", ...headers } }, res => {
          let response = "";
          res.setEncoding("utf8").on("data", chunk => { response += chunk; });
          res.on("end", () => resolve({ status: res.statusCode!, body: JSON.parse(response) }));
        });
        req.on("error", reject); req.end(body === undefined ? undefined : JSON.stringify(body));
      });
    try {
      await app.initialize();
      const status = await call("/api/v1/pipelines/status");
      assert.equal(status.body.aiSummaryEnabled, true);
      assert.doesNotMatch(JSON.stringify(status), new RegExp(token));
      assert.equal(aiCalls, 0);
      assert.equal((await call("/api/v1/pipelines/evidence", "POST", failureEvidence())).status, 401);
      const headers = { authorization: `Bearer ${token}` };
      assert.equal((await call("/api/v1/pipelines/evidence", "POST", { ...failureEvidence(), repository: "other/project" }, headers)).status, 400);
      const accepted = await call("/webhook", "POST", pipelineHook(), { "x-gitlab-event": "Pipeline Hook" });
      assert.equal(accepted.status, 202);
      assert.equal(messages.length, 0);
      assert.equal((await call("/api/v1/pipelines/evidence", "POST", failureEvidence(), headers)).body.stored, true);
      assert.equal(messages.length, 0);
      t.mock.timers.tick(1000);
      for (let i = 0; i < 50 && !(await tasks.query({ status: "sent" })).length; i++) await new Promise(resolve => setImmediate(resolve));
      assert.equal(messages.length, 1);
      assert.equal(aiCalls, 1);
      assert.notEqual(messages[0]!.at?.isAtAll, true);
      assert.match(JSON.stringify(messages[0]), /AI 排查建议/);
      const duplicate = await call("/webhook", "POST", pipelineHook(), { "x-gitlab-event": "Pipeline Hook" });
      assert.equal(duplicate.body.eventId, accepted.body.eventId);
      t.mock.timers.tick(1000);
      const detail = await call(`/api/v1/pipelines/evidence?repository=${encodeURIComponent(project)}&pipelineId=34`, "GET", undefined, headers);
      assert.equal(detail.body.frozen.payload.evidenceStatus, "complete");
      assert(detail.body.completedAt);
      assert.equal((await call("/api/v1/pipelines/evidence?repository=other&pipelineId=1", "GET", undefined, headers)).status, 400);
      assert.equal((await call(`/api/v1/pipelines/evidence?repository=${encodeURIComponent(project)}&pipelineId=99`, "GET", undefined, headers)).status, 404);
      assert.equal((await call("/api/v1/pipelines/evidence")).status, 401);
      assert.equal(messages.length, 1);
    } finally {
      await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
      await app.dispose();
    }
    assert.equal(app.http.resolve("POST", "/api/v1/pipelines/evidence"), undefined);
  });

  it("keeps ordinary pipeline notifications working without evidence settings and reports storage failures safely", async t => {
    const repository = new InMemoryPipelineRepository();
    const app = createRelayApplication([createPipelineEvidenceModule({ ...config, pipelineEvidence: undefined }, repository)]);
    const events: unknown[] = [];
    app.events.subscribe("pipeline", event => { events.push(event); });
    await app.initialize();
    await app.capabilities.invoke("pipelines.failures.accept", pipelineHook());
    assert.equal(events.length, 1);
    const hook = pipelineHook(); hook.object_attributes.status = "success";
    assert.equal((await app.capabilities.invoke("pipelines.failures.accept", hook) as { ignored: boolean }).ignored, true);
    await app.dispose();
    const failing = createRelayApplication([createPipelineEvidenceModule(config, repository)]);
    t.mock.method(repository, "exclusive", async () => { throw new Error("private database connection details"); });
    const response = await failing.http.resolve("POST", "/api/v1/pipelines/evidence")!.handle({ method: "POST",
      url: new URL("http://localhost/api/v1/pipelines/evidence"), headers: { authorization: `Bearer ${token}` }, body: failureEvidence() });
    assert.equal(response.status, 503);
    assert.doesNotMatch(JSON.stringify(response), /private database/);
    await failing.dispose();
  });
});
