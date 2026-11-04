import assert from "node:assert/strict";
import { it } from "node:test";
import { loadAgentConfig } from "../../src/agent/config.js";
import { InMemoryAgentRepository } from "../../src/agent/repository.js";
import { AgentService } from "../../src/agent/service.js";
import { AgentTools } from "../../src/agent/tools.js";
import { parseDecision } from "../../src/agent/protocol.js";
import { AgentError, type AgentDecision, type AgentRun } from "../../src/agent/types.js";
import { CapabilityRegistry } from "../../src/core/capability-registry.js";
import { agentClient, agentConfig, agentTask, finalDecision, otherAgentClient, taskDecision, terminal, until } from "../helpers/agent-fixture.js";

function harness(decide: (input: Record<string, unknown>, call: number, signal?: AbortSignal) => Promise<unknown> | unknown,
  config = agentConfig, repository = new InMemoryAgentRepository(), maxInputChars = 32_000) {
  const capabilities = new CapabilityRegistry();
  let calls = 0;
  capabilities.register({ name: "ai.text.generate", description: "test model", access: "action", inputSchema: {},
    async execute(value, context) {
      const input = value as { input: string };
      const result = await decide(JSON.parse(input.input), ++calls, context?.signal);
      return { id: "test", model: "test", apiStyle: "responses", text: typeof result === "string" ? result : JSON.stringify(result),
        usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15 } };
    } });
  capabilities.register({ name: "notifications.tasks.get", description: "get", access: "read", inputSchema: {}, execute: () => agentTask() });
  capabilities.register({ name: "notifications.failures.list", description: "list", access: "read", inputSchema: {}, execute: () => [agentTask()] });
  const service = new AgentService(config, repository, capabilities, maxInputChars);
  return { service, repository, capabilities, calls: () => calls };
}

it("investigates autonomously using frozen scoped evidence and idempotent admission", async () => {
  const h = harness((input, call) => {
    assert.doesNotMatch(JSON.stringify(input), /private-secret|private\.example|test-agent-web-token/);
    if (call === 1) return { type: "tool", name: "notification_failures", arguments: { channel: "test", limit: 5 } };
    if (call === 2) return taskDecision;
    return { ...finalDecision, evidence: [1, 2] };
  });
  try {
    const results = await Promise.all(Array.from({ length: 5 }, () => h.service.create(agentClient, { goal: "排查通知" }, "same-key")));
    assert.equal(results.filter(result => result.created).length, 1);
    const id = results[0]!.run.id;
    await assert.rejects(h.service.create(agentClient, { goal: "另一目标" }, "same-key"), { code: "idempotency_conflict" });
    await h.service.poll();
    const run = await until(() => h.service.get(agentClient, id), terminal);
    assert.equal(run.status, "succeeded"); assert.equal(run.steps.length, 3); assert.equal(h.calls(), 3);
    assert.equal(run.usage.totalTokens, 45); assert.equal(run.usage.incomplete, false);
    assert.equal("keyHash" in run, false); assert.equal("scope" in run, false);
    assert.equal((await h.service.create(agentClient, { goal: "排查通知" }, "same-key")).created, false);
    assert.equal((await h.service.cancel(agentClient, id)).status, "succeeded");
    await assert.rejects(h.service.get(otherAgentClient, id), { status: 404 });
    await assert.rejects(h.service.cancel(otherAgentClient, id), { status: 404 });
    await assert.rejects(h.service.get({ ...agentClient, repositories: ["different"] }, id), { status: 404 });
  } finally { await h.service.close(); }
});

it("constrains model-selected tools, repositories, channels and data projections", async () => {
  const capabilities = new CapabilityRegistry(), tools = new AgentTools(capabilities), signal = new AbortController().signal;
  let task = agentTask();
  capabilities.register({ name: "notifications.tasks.get", description: "", access: "read", inputSchema: {}, execute: () => task });
  capabilities.register({ name: "notifications.failures.list", description: "", access: "read", inputSchema: {}, execute: () => [task] });
  const data = await tools.execute("notification_task", { id: "task-1" }, agentClient, signal);
  assert.doesNotMatch(JSON.stringify(data), /secret|markdown|payload/);
  assert.match(JSON.stringify(data), /timeout/);
  for (const error of ["HTTP 429", "HTTP 401", "other", undefined]) {
    task.lastError = error;
    const result = await tools.execute("notification_task", { id: "task-1" }, agentClient, signal) as { errorCategory?: string };
    assert.equal(result.errorCategory, error === "HTTP 429" ? "rate_limited" : error === "HTTP 401" ? "authentication_or_permission"
      : error ? "unclassified" : undefined);
  }
  task.task.event.repository = "private";
  await assert.rejects(tools.execute("notification_task", { id: "task-1" }, agentClient, signal), { code: "task_unavailable" });
  assert.deepEqual((await tools.execute("notification_failures", { channel: "test" }, agentClient, signal) as { tasks: unknown[] }).tasks, []);
  task.task.event.repository = undefined;
  await assert.rejects(tools.execute("notification_task", { id: "task-1" }, agentClient, signal), { code: "task_unavailable" });
  await tools.execute("notification_task", { id: "task-1" }, { ...agentClient, repositories: ["*"] }, signal);
  task.task.channel = "app";
  await assert.rejects(tools.execute("notification_task", { id: "task-1" }, agentClient, signal), { code: "task_unavailable" });
  for (const [name, input] of [["notifications.tasks.retry", {}], ["notification_failures", { channel: "app" }],
    ["notification_failures", { channel: "test", limit: 21 }], ["notification_task", { id: 1 }],
    ["notification_task", { id: "x", arbitrary: true }], ["notification_task", null]] as const) {
    await assert.rejects(tools.execute(name, input, agentClient, signal), AgentError);
  }
  const missing = new AgentTools(new CapabilityRegistry());
  await assert.rejects(missing.execute("notification_task", { id: "x" }, agentClient, signal), { code: "task_unavailable" });
});

it("allows correction after a denied tool but never invokes unlisted actions", async () => {
  const h = harness((_input, call) => call === 1 ? { type: "tool", name: "notifications.tasks.retry", arguments: { id: "task-1" } }
    : call === 2 ? taskDecision : { ...finalDecision, evidence: [2], outcome: "incomplete" });
  try {
    const { run } = await h.service.create(agentClient, { goal: "重试通知" }, "denied");
    await h.service.poll();
    const result = await until(() => h.service.get(agentClient, run.id), terminal);
    assert.equal(result.steps[0]?.error, "tool_not_allowed"); assert.equal(result.status, "incomplete");
  } finally { await h.service.close(); }
});

it("rejects invalid model answers without retrying or inventing evidence", async () => {
  for (const decision of ["not json", finalDecision, { type: "tool", name: "x", arguments: [], extra: true }]) {
    const h = harness(() => decision);
    try {
      const { run } = await h.service.create(agentClient, { goal: "查询" }, "invalid");
      await h.service.poll();
      assert.equal((await until(() => h.service.get(agentClient, run.id), terminal)).error, "invalid_model_output");
      assert.equal(h.calls(), 1);
    } finally { await h.service.close(); }
  }
  const run = { steps: [{ number: 1, decision: taskDecision, result: {} }] } as AgentRun;
  for (const value of [{ ...finalDecision, summary: "" }, { ...finalDecision, evidence: [99] }, { ...finalDecision, evidence: [] },
    { ...finalDecision, outcome: "sent" }, { ...finalDecision, extra: true }, { type: "tool", name: 1, arguments: {} }]) {
    assert.throws(() => parseDecision(JSON.stringify(value), run), { code: "invalid_model_output" });
  }
});

it("bounds iterations, context, admission and upstream failures", async () => {
  for (const [config, maxInput, decide, error] of [
    [{ ...agentConfig, maxRounds: 1 }, 32000, () => taskDecision, "round_limit"],
    [agentConfig, 1, () => taskDecision, "context_limit"],
    [agentConfig, 32000, () => { throw new Error("secret upstream URL"); }, "model_failed"],
  ] as const) {
    const h = harness(decide, config, undefined, maxInput);
    try {
      const { run } = await h.service.create(agentClient, { goal: "查询" }, "bounded");
      await h.service.poll();
      const result = await until(() => h.service.get(agentClient, run.id), terminal);
      assert.equal(result.error, error); assert.doesNotMatch(JSON.stringify(result), /secret upstream/);
    } finally { await h.service.close(); }
  }
  const h = harness(() => taskDecision, { ...agentConfig, maxPendingRuns: 1 });
  try {
    const { run } = await h.service.create(agentClient, { goal: "查询" }, "one");
    await assert.rejects(h.service.create(agentClient, { goal: "查询" }, "two"), { status: 429 });
    await h.service.cancel(agentClient, run.id);
    await h.service.create(agentClient, { goal: "查询" }, "two");
    for (const [body, key] of [[{}, "x"], [{ goal: " " }, "x"], [{ goal: "x", tools: [] }, "x"],
      [{ goal: "x", context: { notificationTaskId: 5 } }, "x"], [{ goal: "x" }, "invalid key"], [null, "x"]]) {
      await assert.rejects(h.service.create(agentClient, body, key), { code: "invalid_input" });
    }
  } finally { await h.service.close(); }
  await assert.rejects(h.service.create(agentClient, { goal: "x" }, "stopped"), { status: 503 });
});

it("cancels a model that ignores abort and rejects its late result", async () => {
  let resolve!: (value: AgentDecision) => void;
  const h = harness(() => new Promise<AgentDecision>(done => { resolve = done; }));
  try {
    const { run } = await h.service.create(agentClient, { goal: "查询" }, "cancel");
    await h.service.poll(); await until(async () => h.calls(), count => count === 1);
    assert.equal((await h.service.cancel(agentClient, run.id)).status, "cancelled");
    resolve(taskDecision);
    await h.service.close();
    assert.equal((await h.service.get(agentClient, run.id)).status, "cancelled");
    assert.equal(h.calls(), 1);
  } finally { await h.service.close(); }
});

it("enforces a total deadline even when the model ignores cancellation", async () => {
  const h = harness(() => new Promise(() => {}), { ...agentConfig, maxDurationMs: 25 });
  try {
    const { run } = await h.service.create(agentClient, { goal: "查询" }, "timeout");
    await h.service.poll();
    assert.equal((await until(() => h.service.get(agentClient, run.id), terminal)).error, "deadline_exceeded");
  } finally { await h.service.close(); }
});

it("recovers persisted decisions without regenerating them and fails ambiguous in-flight generations", async () => {
  for (const phase of ["tool_pending", "model_pending", "ready"] as const) {
    let now = Date.now();
    const repository = new InMemoryAgentRepository(() => now);
    const h = harness(() => finalDecision, agentConfig, repository);
    try {
      const { run } = await h.service.create(agentClient, { goal: "查询" }, phase);
      const claimed = (await repository.claim("crashed", 10))!;
      claimed.phase = phase; claimed.rounds = 1;
      if (phase !== "model_pending") claimed.steps.push({ number: 1, decision: taskDecision,
        ...(phase === "ready" ? { result: { status: "queued" } } : {}) });
      await repository.save(claimed, "crashed"); now += 20;
      assert.equal(await repository.renew(run.id, "crashed", 10), false);
      await h.service.poll();
      const result = await until(() => h.service.get(agentClient, run.id), terminal);
      assert.equal(result.status, phase === "model_pending" ? "failed" : "succeeded");
      assert.equal(h.calls(), phase === "model_pending" ? 0 : 1);
      assert.equal(await repository.save({ ...claimed, status: "succeeded" }, "crashed"), false);
    } finally { await h.service.close(); }
  }
});

it("stops cleanly during generation and rejects changed scopes on recovery", async () => {
  const h = harness(() => new Promise(() => {}));
  const { run } = await h.service.create(agentClient, { goal: "查询" }, "shutdown");
  await h.service.poll(); await until(async () => h.calls(), count => count === 1);
  await h.service.close();
  assert.equal((await h.service.get(agentClient, run.id)).error, "interrupted");
  const repository = new InMemoryAgentRepository();
  const first = harness(() => taskDecision, agentConfig, repository);
  const pending = await first.service.create(agentClient, { goal: "查询" }, "scope"); await first.service.close();
  const second = harness(() => taskDecision, { ...agentConfig, clients: [] }, repository);
  try {
    await second.service.poll();
    assert.equal((await until(() => repository.get(pending.run.id), terminal))?.error, "scope_changed");
    assert.equal(second.calls(), 0);
  } finally { await second.service.close(); }
});

it("validates dedicated client configuration without echoing credentials", () => {
  assert.equal(loadAgentConfig({}).enabled, false);
  for (const raw of ["not json secret", "{}", JSON.stringify([agentClient, agentClient]), JSON.stringify([{ ...agentClient, token: "short" }]),
    JSON.stringify([{ ...agentClient, channels: [] }]), JSON.stringify([{ ...agentClient, unexpected: true }])]) {
    assert.throws(() => loadAgentConfig({ AGENT_ENABLED: "true", AGENT_CLIENTS_JSON: raw }), error => {
      assert.doesNotMatch(String(error), /not json secret|test-agent-web-token|short/); return true;
    });
  }
  assert.throws(() => loadAgentConfig({ AGENT_ENABLED: "yes" }));
  assert.throws(() => loadAgentConfig({ AGENT_ENABLED: "true" }));
  assert.throws(() => loadAgentConfig({ AGENT_MAX_ROUNDS: "0" }));
  assert.throws(() => loadAgentConfig({ AGENT_MAX_DURATION_MS: "NaN" }));
});
