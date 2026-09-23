import { assertActionNavigation } from "../helpers/dingtalk-navigation.js";
import assert from "node:assert/strict";
import { once } from "node:events";
import { request as httpRequest } from "node:http";
import { describe, it } from "node:test";
import { createRelayApplication, type RelayApplication } from "../../src/application.js";
import type { Config } from "../../src/config.js";
import { exactPath } from "../../src/core/http-routes.js";
import { createRelayServer } from "../../src/server.js";

const config = { host: "127.0.0.1", port: 8000,
  dingTalkAccessToken: "token", dingTalkSecret: "SECsecret", timeoutMs: 1000,
  notificationQueue: { driver: "inline" as const, name: "test-notifications", redisUrl: "redis://127.0.0.1:6379",
    attempts: 2, backoffMs: 10, workerConcurrency: 1 },
  storage: { driver: "memory" as const, databaseUrl: "postgres://relayhub:relayhub@127.0.0.1:5432/relayhub" } };

interface TestResponse {
  status: number;
  json<T>(): T;
}

function request(
  url: string,
  options: { method?: string; headers?: Record<string, string>; body?: string } = {},
): Promise<TestResponse> {
  return new Promise((resolve, reject) => {
    const outgoing = httpRequest(url, { method: options.method, headers: options.headers }, (incoming) => {
      const chunks: Buffer[] = [];
      incoming.on("data", (chunk: Buffer | string) => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
      incoming.on("end", () => {
        const body = Buffer.concat(chunks).toString("utf8");
        resolve({ status: incoming.statusCode ?? 0, json: <T>() => JSON.parse(body) as T });
      });
    });
    outgoing.on("error", reject);
    if (options.body !== undefined) outgoing.write(options.body);
    outgoing.end();
  });
}

async function listen(serverConfig: Config = config, application?: RelayApplication) {
  const server = createRelayServer(serverConfig, application);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert(address && typeof address === "object");
  return { server, url: `http://127.0.0.1:${address.port}` };
}

describe("webhook relay", () => {
  it("notifies a large GitLab push and its CI release once each without retaining changed paths", async () => {
    const originalFetch = globalThis.fetch;
    const messages: Array<{ msgtype: string; markdown?: { text: string } }> = [];
    globalThis.fetch = async (_input, init) => {
      messages.push(JSON.parse(String(init?.body)));
      return new Response(JSON.stringify({ errcode: 0 }), { status: 200 });
    };
    const { server, url } = await listen();
    try {
      const commit = "a".repeat(40);
      const push = JSON.stringify({ ref: "refs/heads/master", after: commit,
        project: { name: "manuals" }, user_name: "王工",
        commits: [{ id: commit, message: "恢复历史资料", added: Array.from({ length: 23210 },
          (_, index) => `新版ERPQ7/需求文档/供应商报价附件和历史测试用例-${index}.docx`) }] });
      assert(Buffer.byteLength(push) > 1024 * 1024);
      const release = JSON.stringify({ status: "success", repository: "neewer/manuals", branch: "master",
        version: "release-1234567890abcdef1234", commit, summary: "恢复历史资料", actor: "王工",
        url: "http://manuals.example/", pipelineUrl: "http://gitlab.example/manuals/-/pipelines/1",
        documents: 76, occurredAt: "2026-09-16T08:00:00Z" });
      for (const [body, headers] of [[push, { "x-gitlab-event": "Push Hook" }],
        [release, { "x-relayhub-event": "release" }]] as const) {
        for (let attempt = 0; attempt < 2; attempt++) {
          assert.equal((await request(`${url}/webhook`, { method: "POST", body, headers })).status, 200);
        }
      }
      assert.deepEqual(messages.map((message) => message.msgtype), ["markdown", "actionCard"]);
      assert.match(messages[0]!.markdown!.text, /恢复历史资料/);
      assert.doesNotMatch(messages[0]!.markdown!.text, /供应商报价附件/);
      const history = (await request(`${url}/api/v1/events?type=push`)).json<unknown[]>();
      assert.equal(history.length, 1);
      assert(Buffer.byteLength(JSON.stringify(history)) < 2048);
    } finally {
      globalThis.fetch = originalFetch;
      server.close();
      await once(server, "close");
    }
  });

  it("rejects oversized webhook and API bodies before publishing events", async () => {
    const application = createRelayApplication();
    let events = 0;
    application.events.subscribe("*", () => { events++; });
    application.http.register({ id: "body-limit-test", method: "POST", match: exactPath("/body-limit-test"),
      handle: async () => ({ status: 200, body: {} }) });
    const { server, url } = await listen(config, application);
    try {
      for (const [path, limit] of [["/webhook", 16], ["/body-limit-test", 1]] as const) {
        const response = await request(`${url}${path}`, { method: "POST",
          headers: { "x-gitlab-event": "Push Hook" }, body: "x".repeat(limit * 1024 * 1024 + 1) });
        assert.equal(response.status, 413);
        assert.match(response.json<{ error: string }>().error, new RegExp(`${limit} MiB`));
      }
      assert.equal(events, 0);
    } finally {
      server.close();
      await once(server, "close");
      await application.dispose();
    }
  });

  it("NEEWER 原生 Pipeline Hook 自动发送失败卡片并忽略其他状态", async () => {
    const originalFetch = globalThis.fetch;
    let deliveries = 0;
    globalThis.fetch = async (_input, init) => {
      const message = JSON.parse(String(init?.body)) as { msgtype: string; actionCard: { text: string; btns: Array<{ title: string; actionURL: string }> } };
      deliveries++;
      assert.equal(message.msgtype, "actionCard");
      assert.match(message.actionCard.text, /流水线未通过/);
      assert.equal("singleURL" in message.actionCard, false);
      assert.equal("singleTitle" in message.actionCard, false);
      assert.equal(message.actionCard.btns.length, 2);
      assertActionNavigation(message.actionCard.btns[0]!, "查看失败详情", "http://gitlab.example/manuals/-/pipelines/34", "browser");
      assertActionNavigation(message.actionCard.btns[1]!, "查看本次提交", `http://gitlab.example/manuals/-/commit/${"a".repeat(40)}`, "browser");
      return new Response(JSON.stringify({ errcode: 0 }), { status: 200 });
    };
    const { server, url } = await listen();
    try {
      const payload = { object_attributes: { id: 34, status: "failed", sha: "a".repeat(40) },
        project: { path_with_namespace: "neewer/manuals", web_url: "http://gitlab.example/manuals" } };
      const options = { method: "POST", headers: { "x-gitlab-event": "Pipeline Hook" } };
      const failed = await request(`${url}/webhook`, { ...options, body: JSON.stringify(payload) });
      assert.equal(failed.status, 200);
      assert.equal(failed.json<{ type: string }>().type, "pipeline");
      for (const status of ["success", "running", "pending"]) {
        const response = await request(`${url}/webhook`, { ...options,
          body: JSON.stringify({ ...payload, object_attributes: { ...payload.object_attributes, status } }) });
        assert.equal(response.status, 202);
        assert.equal(response.json<{ ignored: boolean }>().ignored, true);
      }
      for (const body of ["not-json", JSON.stringify({ ...payload, project: {} })]) {
        assert.equal((await request(`${url}/webhook`, { ...options, body })).status, 400);
      }
      assert.equal(deliveries, 1);
    } finally {
      globalThis.fetch = originalFetch;
      server.close();
      await once(server, "close");
    }
  });

  it("NEEWER 发布事件通过签名卡片发送，重复事件只通知一次", async () => {
    const originalFetch = globalThis.fetch;
    const messages: Array<{ msgtype: string; actionCard: { text: string; btns: Array<{ title: string; actionURL: string }> } }> = [];
    globalThis.fetch = async (_input, init) => {
      messages.push(JSON.parse(String(init?.body)));
      return new Response(JSON.stringify({ errcode: 0 }), { status: 200 });
    };
    const { server, url } = await listen();
    try {
      const body = JSON.stringify({ status: "success", repository: "neewer/manuals", branch: "master",
        version: "release-1234567890abcdef1234", commit: "a".repeat(40), summary: "更新采购操作说明", actor: "王工",
        url: "http://192.168.2.83:8000/", pipelineUrl: "http://192.168.2.105:8000/project/-/pipelines/1",
        documents: 76, occurredAt: "2026-09-15T12:00:00Z" });
      for (let attempt = 0; attempt < 2; attempt++) {
        const response = await request(`${url}/webhook`, { method: "POST", body,
          headers: { "x-relayhub-event": "release" } });
        assert.equal(response.status, 200);
        assert.equal(response.json<{ type: string }>().type, "release");
      }
      assert.equal(messages.length, 1);
      assert.equal(messages[0]?.msgtype, "actionCard");
      assert.match(messages[0]!.actionCard.text, /新版本已上线/);
      assert.equal("singleURL" in messages[0]!.actionCard, false);
      assert.equal("singleTitle" in messages[0]!.actionCard, false);
      assert.deepEqual(messages[0]?.actionCard.btns.map((button) => button.title), ["打开说明中心", "查看发布记录"]);
      assertActionNavigation(messages[0]!.actionCard.btns[0]!, "打开说明中心", "http://192.168.2.83:8000/", "browser");
      assertActionNavigation(messages[0]!.actionCard.btns[1]!, "查看发布记录", "http://192.168.2.105:8000/project/-/pipelines/1", "browser");
    } finally {
      globalThis.fetch = originalFetch;
      server.close();
      await once(server, "close");
    }
  });

  it("NEEWER 无效发布事件返回明确错误", async () => {
    const { server, url } = await listen();
    try {
      for (const body of ["not-json", "{}", '{"status":"failed"}']) {
        const response = await request(`${url}/webhook`, { method: "POST", body,
          headers: { "x-relayhub-event": "release" } });
        assert.equal(response.status, 400);
      }
    } finally {
      server.close();
      await once(server, "close");
    }
  });

  it("relays a GitHub push without authentication", async () => {
    const originalFetch = globalThis.fetch;
    let dingMarkdown = "";
    globalThis.fetch = async (_input, init) => {
      const value = JSON.parse(String(init?.body)) as { msgtype: string; markdown: { text: string } };
      assert.equal(value.msgtype, "markdown");
      dingMarkdown = value.markdown.text;
      return new Response(JSON.stringify({ errcode: 0 }), { status: 200 });
    };
    const { server, url } = await listen();
    try {
      const body = JSON.stringify({ ref: "refs/heads/main", repository: { name: "relayhub" },
        commits: [{ id: "abcdef123", message: "feat: relay" }] });
      const response = await request(`${url}/webhook`, { method: "POST", body,
        headers: { "x-github-event": "push" } });
      assert.equal(response.status, 200);
      assert.equal(response.json<{ queued: boolean }>().queued, false);
      assert.match(dingMarkdown, /\*\*📦 relayhub · main\*\*/);
      assert.match(dingMarkdown, /\*\*📝 提交信息\*\*/);
      assert.match(dingMarkdown, /\n\nfeat: relay$/);
      assert.doesNotMatch(dingMarkdown, /\*\*feat: relay\*\*/);
    } finally {
      globalThis.fetch = originalFetch;
      server.close();
      await once(server, "close");
    }
  });

  it("acknowledges a persisted queue submission with 202", async () => {
    const application = createRelayApplication();
    const redisConfig: Config = {
      ...config,
      notificationQueue: { ...config.notificationQueue, driver: "redis" },
    };
    const { server, url } = await listen(redisConfig, application);
    try {
      const body = JSON.stringify({ ref: "refs/heads/main", project: { name: "relayhub" }, commits: [] });
      const response = await request(`${url}/webhook`, {
        method: "POST",
        body,
        headers: { "x-gitlab-event": "Push Hook" },
      });
      assert.equal(response.status, 202);
      assert.equal(response.json<{ queued: boolean }>().queued, true);
    } finally {
      server.close();
      await once(server, "close");
      await application.dispose();
    }
  });

  it("exposes notification queue status", async () => {
    const { server, url } = await listen();
    try {
      const response = await request(`${url}/api/v1/notifications/queue`);
      assert.equal(response.status, 200);
      assert.deepEqual(response.json(), {
        driver: "inline",
        name: "inline",
        ready: true,
        paused: false,
        workers: 0,
        counts: { waiting: 0, active: 0, delayed: 0, completed: 0, failed: 0 },
        recovery: { running: false, checking: false, checked: 0 },
      });
    } finally {
      server.close();
      await once(server, "close");
    }
  });

  it("lists failed notification tasks with delivery detail and supports cancellation", async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async () => { throw new Error("DingTalk unavailable"); };
    const { server, url } = await listen({ ...config, access: { adminToken: "test-admin-token".repeat(3), trustedWebhookIps: ["127.0.0.1"] } });
    try {
      const delivery = await request(`${url}/webhook`, {
        method: "POST",
        body: JSON.stringify({ ref: "refs/heads/main", project: { name: "relayhub" }, commits: [] }),
        headers: { "x-gitlab-event": "Push Hook" },
      });
      assert.equal(delivery.status, 502);

      const failures = await request(`${url}/api/v1/notifications/failures?channel=dingtalk&limit=10`);
      assert.equal(failures.status, 200);
      const tasks = failures.json<Array<{ task: { id: string }; status: string }>>();
      assert.equal(tasks.length, 1);
      assert.equal(tasks[0]?.status, "failed");

      const detail = await request(`${url}/api/v1/notifications/tasks/${tasks[0]!.task.id}`);
      assert.equal(detail.status, 200);
      assert.equal(detail.json<{ deliveries: unknown[] }>().deliveries.length, 1);

      const cancelled = await request(`${url}/api/v1/notifications/tasks/${tasks[0]!.task.id}/cancel`, { method: "POST", headers: { authorization: `Bearer ${"test-admin-token".repeat(3)}` } });
      assert.equal(cancelled.status, 200);
      assert.equal(cancelled.json<{ status: string }>().status, "cancelled");
    } finally {
      globalThis.fetch = originalFetch;
      server.close();
      await once(server, "close");
    }
  });

  it("accepts a legacy GitLab push from the explicitly trusted loopback source", async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async () => new Response(JSON.stringify({ errcode: 0 }), { status: 200 });
    const { server, url } = await listen();
    try {
      const response = await request(`${url}/webhook`, { method: "POST", body: "{}",
        headers: { "x-gitlab-event": "Push Hook" } });
      assert.equal(response.status, 200);
    } finally {
      globalThis.fetch = originalFetch;
      server.close();
      await once(server, "close");
    }
  });

  it("ingests, queries, and evaluates test runs over the module HTTP API", async () => {
    const { server, url } = await listen();
    try {
      const input = {
        externalId: "pipeline-42",
        project: "relayhub",
        source: "jenkins",
        repository: "relayhub",
        branch: "main",
        startedAt: "2026-01-01T00:00:00Z",
        completedAt: "2026-01-01T00:00:01Z",
        suites: [{ name: "unit", cases: [{ name: "works", status: "passed", durationMs: 100 }] }],
      };
      const created = await request(`${url}/api/v1/test-runs`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(input),
      });
      assert.equal(created.status, 201);
      const run = created.json<{ id: string }>();

      const queried = await request(`${url}/api/v1/test-runs?project=relayhub&branch=main`);
      assert.equal(queried.status, 200);
      assert.equal(queried.json<unknown[]>().length, 1);

      const found = await request(`${url}/api/v1/test-runs/${encodeURIComponent(run.id)}`);
      assert.equal(found.status, 200);

      const gate = await request(`${url}/api/v1/test-runs/${encodeURIComponent(run.id)}/quality-gate`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ minPassRate: 100 }),
      });
      assert.equal(gate.status, 200);
      assert.equal(gate.json<{ passed: boolean }>().passed, true);

      const invalid = await request(`${url}/api/v1/test-runs?status=unknown`);
      assert.equal(invalid.status, 400);
    } finally {
      server.close();
      await once(server, "close");
    }
  });

  it("handles health checks, unknown routes, ignored events, and invalid JSON", async () => {
    const { server, url } = await listen();
    try {
      const health = await request(`${url}/health`);
      assert.equal(health.status, 200);
      assert.deepEqual(health.json(), { status: "ok" });

      assert.equal((await request(`${url}/unknown`)).status, 404);
      assert.equal((await request(`${url}/webhook`, {
        method: "POST", body: "{}", headers: { "x-github-event": "issues" },
      })).status, 202);
      assert.equal((await request(`${url}/webhook`, { method: "POST", body: "{}" })).status, 400);
      assert.equal((await request(`${url}/api/v1/test-runs`, {
        method: "POST", body: "{", headers: { "content-type": "application/json" },
      })).status, 400);
    } finally {
      server.close();
      await once(server, "close");
    }
  });
});
