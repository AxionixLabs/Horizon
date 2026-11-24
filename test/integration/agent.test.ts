import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { it } from "node:test";
import { createRelayApplication } from "../../src/application.js";
import { createRelayServer } from "../helpers/authenticated-server.js";
import { createAgentModule } from "../../src/agent/module.js";
import { InMemoryAgentRepository } from "../../src/agent/repository.js";
import { createAiModule } from "../../src/ai/module.js";
import { ResponsesAdapter } from "../../src/ai/adapters/responses.js";
import { ChatCompletionsAdapter } from "../../src/ai/adapters/chat-completions.js";
import { agentClient, agentConfig, agentTask, finalDecision, otherAgentClient, taskDecision, terminal, until } from "../helpers/agent-fixture.js";
import { aiConfig } from "../helpers/ai-fixture.js";
import { qaAppConfig } from "../helpers/qa-snapshot-fixture.js";
import type { AgentRun } from "../../src/agent/types.js";

for (const apiStyle of ["responses", "chat-completions"] as const) {
  it(`runs the external goal API through the unified ${apiStyle} adapter with isolated client authorization`, async () => {
    let calls = 0;
    const ai = { ...aiConfig, apiStyle };
    const fakeFetch: typeof fetch = async () => {
      const text = JSON.stringify(++calls % 2 === 1 ? taskDecision : finalDecision);
      return new Response(JSON.stringify(apiStyle === "responses"
        ? { id: "r", model: "test", status: "completed", output: [{ type: "message", role: "assistant", status: "completed",
          content: [{ type: "output_text", text }] }] }
        : { id: "c", model: "test", choices: [{ finish_reason: "stop", message: { role: "assistant", content: text } }] }),
      { headers: { "content-type": "application/json" } });
    };
    const config = { ...qaAppConfig, ai, agent: agentConfig };
    const repository = new InMemoryAgentRepository();
    const app = createRelayApplication([createAiModule(config, apiStyle === "responses"
      ? [new ResponsesAdapter(ai, fakeFetch)] : [new ChatCompletionsAdapter(ai, fakeFetch)]), createAgentModule(config, repository)]);
    app.capabilities.register({ name: "notifications.tasks.get", description: "fixture", access: "read", inputSchema: {}, execute: () => agentTask() });
    const server = createRelayServer(config, app);
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1/agent/runs`;
    const headers = { authorization: `Bearer ${agentClient.token}`, "content-type": "application/json", "idempotency-key": "http-test" };
    try {
      assert.equal((await fetch(base, { method: "POST", body: "not JSON" })).status, 401);
      assert.equal((await fetch(base, { method: "POST", headers: { authorization: "Bearer administrator" }, body: "not JSON" })).status, 401);
      assert.equal((await fetch(base, { method: "POST", headers, body: "not JSON" })).status, 400);
      assert.equal((await fetch(base, { method: "POST", headers, body: JSON.stringify({ goal: "x", clientId: otherAgentClient.id }) })).status, 400);
      const response = await fetch(base, { method: "POST", headers, body: JSON.stringify({ goal: "排查 task-1", context: { notificationTaskId: "task-1" } }) });
      assert.equal(response.status, 202);
      const run = await response.json() as AgentRun;
      assert.equal(run.status, "queued");
      assert.equal((await fetch(`${base}/${run.id}`, { headers })).status, 200);
      assert.equal(calls, 0); // Queries and submission do not run the model in the HTTP handler.
      assert.equal((await fetch(`${base}/${run.id}`, { headers: { authorization: `Bearer ${otherAgentClient.token}` } })).status, 404);
      assert.equal((await fetch(`${base}/${run.id}/cancel`, { method: "POST", headers: { authorization: `Bearer ${otherAgentClient.token}` } })).status, 404);
      const duplicate = await fetch(base, { method: "POST", headers, body: JSON.stringify({ goal: "排查 task-1", context: { notificationTaskId: "task-1" } }) });
      assert.equal(duplicate.status, 200);
      assert.equal((await duplicate.json() as { id: string }).id, run.id);
      assert.equal((await fetch(base, { method: "POST", headers, body: JSON.stringify({ goal: "different" }) })).status, 409);
      await app.initialize();
      const result = await until(async () => (await fetch(`${base}/${run.id}`, { headers })).json() as Promise<AgentRun>, terminal);
      assert.equal(result.status, "succeeded"); assert.equal(calls, 2);
      assert.equal(result.usage.incomplete, true);
      assert.doesNotMatch(JSON.stringify(result), /private-secret|test-agent-web-token|keyHash/);
      assert.equal((await fetch(`${base}/${run.id}/cancel`, { method: "POST", headers })).status, 200);
      assert.equal(calls, 2);
    } finally {
      server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); await app.dispose();
    }
    assert.equal(app.http.resolve("POST", "/api/v1/agent/runs"), undefined);
  });
}

it("does not leak storage errors through the Agent HTTP boundary", async () => {
  const repository = new InMemoryAgentRepository();
  repository.create = async () => { throw new Error("postgres://private-user:secret@server"); };
  const config = { ...qaAppConfig, ai: aiConfig, agent: agentConfig };
  const app = createRelayApplication([createAgentModule(config, repository)]);
  const route = app.http.resolve("POST", "/api/v1/agent/runs")!;
  try {
    assert.equal(route.authorize?.({ authorization: "Bearer invalid" })?.status, 401);
    const result = await route.handle({ method: "POST", url: new URL("http://localhost/api/v1/agent/runs"),
      headers: { authorization: `Bearer ${agentClient.token}`, "idempotency-key": "test" }, body: { goal: "check" } });
    assert.deepEqual(result, { status: 503, body: { error: "agent_unavailable" } });
  } finally { await app.dispose(); }
  const disabled = createRelayApplication([createAgentModule({ ...config, agent: { ...agentConfig, enabled: false } }, repository)]);
  try {
    await disabled.initialize();
    assert.equal(disabled.http.resolve("POST", "/api/v1/agent/runs")!.authorize?.({})?.status, 503);
  } finally { await disabled.dispose(); }
});
