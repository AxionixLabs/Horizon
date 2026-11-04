import { createHash, randomUUID } from "node:crypto";
import type { AiTextResult } from "../ai/types.js";
import type { CapabilityRegistry } from "../core/capability-registry.js";
import type { AgentConfig } from "./config.js";
import { AGENT_INSTRUCTIONS, parseDecision } from "./protocol.js";
import type { AgentRepository } from "./repository.js";
import { AgentTools } from "./tools.js";
import { AgentError, exactKeys, object, sameScope, type AgentClient, type AgentRun } from "./types.js";

const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const LEASE_MS = 15_000;

function abortable<T>(pending: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const abort = () => reject(new AgentError("interrupted", 503));
    signal.addEventListener("abort", abort, { once: true });
    if (signal.aborted) abort();
    pending.then(resolve, reject).finally(() => signal.removeEventListener("abort", abort));
  });
}

export class AgentService {
  private readonly tools: AgentTools;
  private readonly active = new Map<string, { abort: AbortController; promise: Promise<void> }>();
  private timer?: NodeJS.Timeout;
  private polling?: Promise<void>;
  private stopped = false;

  constructor(private readonly config: AgentConfig, private readonly repository: AgentRepository,
    private readonly capabilities: CapabilityRegistry, private readonly maxInputChars: number) {
    this.tools = new AgentTools(capabilities);
  }

  async create(client: AgentClient, input: unknown, key: unknown) {
    if (this.stopped) throw new AgentError("agent_stopped", 503);
    const value = object(input); exactKeys(value, ["goal", "context"]);
    if (typeof value.goal !== "string" || !value.goal.trim() || value.goal.length > 4000
      || typeof key !== "string" || !/^[a-zA-Z0-9._:-]{1,128}$/.test(key)) throw new AgentError("invalid_input");
    const context = value.context === undefined ? {} : object(value.context);
    exactKeys(context, ["notificationTaskId"]);
    if (context.notificationTaskId !== undefined && (typeof context.notificationTaskId !== "string"
      || !context.notificationTaskId || context.notificationTaskId.length > 256)) throw new AgentError("invalid_input");
    const goal = value.goal.trim(), normalized = context as AgentRun["context"], createdAt = new Date().toISOString();
    const scope = { channels: [...client.channels], repositories: [...client.repositories] };
    const result = await this.repository.create({ id: randomUUID(), clientId: client.id, keyHash: hash(key),
      requestHash: hash(JSON.stringify({ goal, context: normalized, channels: [...scope.channels].sort(), repositories: [...scope.repositories].sort() })),
      scope, goal, context: normalized, status: "queued", phase: "ready", createdAt, updatedAt: createdAt,
      deadlineAt: new Date(Date.now() + this.config.maxDurationMs).toISOString(), rounds: 0,
      usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0, incomplete: false }, steps: [] }, this.config.maxPendingRuns);
    if (this.timer) this.kick();
    return { run: this.view(result.run), created: result.created };
  }

  private view(run: AgentRun) {
    const { clientId: _client, keyHash: _key, requestHash: _request, scope: _scope, phase: _phase, ...view } = run;
    return { ...view, kind: "notification_diagnosis" as const, performedActions: [] };
  }

  private async owned(client: AgentClient, id: string) {
    const run = await this.repository.get(id);
    if (!run || run.clientId !== client.id || !sameScope(run.scope, client)) throw new AgentError("run_not_found", 404);
    return run;
  }

  async get(client: AgentClient, id: string) { return this.view(await this.owned(client, id)); }
  async cancel(client: AgentClient, id: string) {
    await this.owned(client, id);
    const run = await this.repository.cancel(id, client.id);
    this.active.get(id)?.abort.abort();
    return this.view(run!);
  }

  start() {
    if (this.timer || this.stopped) return;
    this.timer = setInterval(() => this.kick(), 1000); this.timer.unref();
    this.kick();
  }

  private kick() {
    void this.poll().catch(() => {
      console.error(JSON.stringify({ event: "agent.poll.failed", error: "storage_unavailable" }));
    });
  }

  poll(): Promise<void> {
    this.polling ??= this.drain().finally(() => { this.polling = undefined; });
    return this.polling;
  }

  private async drain(): Promise<void> {
    while (!this.stopped && this.active.size < this.config.maxConcurrentRuns) {
      const owner = randomUUID(), run = await this.repository.claim(owner, LEASE_MS);
      if (!run) break;
      const abort = new AbortController();
      const promise = Promise.resolve().then(() => this.execute(run, owner, abort)).catch(error => {
        if (error instanceof AgentError && error.code === "lease_lost") return;
        console.error(JSON.stringify({ event: "agent.run.failed", runId: run.id, error: "storage_unavailable" }));
      }).finally(() => { this.active.delete(run.id); });
      this.active.set(run.id, { abort, promise });
    }
  }

  private async execute(run: AgentRun, owner: string, abort: AbortController) {
    const deadline = setTimeout(() => abort.abort(), Math.max(0, Date.parse(run.deadlineAt) - Date.now()));
    let renewal: Promise<void> | undefined;
    const heartbeat = setInterval(() => {
      if (renewal) return;
      renewal = this.repository.renew(run.id, owner, LEASE_MS).then(ok => { if (!ok) abort.abort(); }, () => abort.abort())
        .finally(() => { renewal = undefined; });
    }, LEASE_MS / 3);
    const save = async () => {
      run.updatedAt = new Date().toISOString();
      if (!await this.repository.save(run, owner)) throw new AgentError("lease_lost", 409);
    };
    try {
      const client = this.config.clients.find(value => value.id === run.clientId);
      if (!client || !sameScope(client, run.scope)) throw new AgentError("scope_changed", 403);
      // A crashed in-flight generation is deliberately not billed a second time.
      if (run.phase === "model_pending") throw new AgentError("model_interrupted", 503);
      while (true) {
        if (this.stopped) throw new AgentError("interrupted", 503);
        if (Date.now() >= Date.parse(run.deadlineAt)) throw new AgentError("deadline_exceeded", 408);
        abort.signal.throwIfAborted();
        if (run.phase === "tool_pending") {
          const step = run.steps.at(-1)!;
          if (step.decision.type !== "tool") throw new AgentError("invalid_checkpoint", 500);
          try { step.result = await abortable(this.tools.execute(step.decision.name, step.decision.arguments, run.scope, abort.signal), abort.signal); }
          catch (error) { step.error = error instanceof AgentError ? error.code : "tool_failed"; }
          abort.signal.throwIfAborted();
          run.phase = "ready"; await save();
          continue;
        }
        if (run.rounds >= this.config.maxRounds) throw new AgentError("round_limit", 422);
        const input = JSON.stringify({ time: new Date().toISOString(), goal: run.goal, context: run.context,
          scope: run.scope, tools: this.tools.describe(run.scope), steps: run.steps });
        if (input.length + AGENT_INSTRUCTIONS.length > this.maxInputChars) throw new AgentError("context_limit", 422);
        const incompleteUsage = run.usage.incomplete;
        run.rounds++; run.phase = "model_pending"; run.usage.incomplete = true; await save();
        const result = await abortable(this.capabilities.invoke("ai.text.generate", { input, instructions: AGENT_INSTRUCTIONS,
          maxOutputTokens: this.config.maxOutputTokens }, { signal: abort.signal }), abort.signal) as AiTextResult;
        abort.signal.throwIfAborted();
        if (result.usage) {
          run.usage.incomplete = incompleteUsage;
          run.usage.inputTokens += result.usage.inputTokens; run.usage.outputTokens += result.usage.outputTokens;
          run.usage.totalTokens += result.usage.totalTokens;
        } else run.usage.incomplete = true;
        const decision = parseDecision(result.text, run);
        run.steps.push({ number: run.rounds, decision });
        if (decision.type === "final") {
          run.result = decision; run.status = decision.outcome === "answered" ? "succeeded" : "incomplete";
          run.phase = "ready"; await save(); return;
        }
        run.phase = "tool_pending"; await save();
      }
    } catch (error) {
      run.status = "failed";
      run.error = this.stopped ? "interrupted" : Date.now() >= Date.parse(run.deadlineAt) ? "deadline_exceeded"
        : error instanceof AgentError ? error.code : abort.signal.aborted ? "interrupted" : "model_failed";
      await save();
    } finally { clearInterval(heartbeat); clearTimeout(deadline); await renewal; }
  }

  async close() {
    this.stopped = true;
    if (this.timer) clearInterval(this.timer);
    await this.polling;
    for (const execution of this.active.values()) execution.abort.abort();
    await Promise.allSettled([...this.active.values()].map(execution => execution.promise));
  }
}
