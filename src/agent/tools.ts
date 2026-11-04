import type { CapabilityRegistry } from "../core/capability-registry.js";
import type { NotificationTaskRecord } from "../notifications/types.js";
import { AgentError, exactKeys, object, type AgentScope } from "./types.js";

function authorized(record: NotificationTaskRecord, scope: AgentScope): boolean {
  return scope.channels.includes(record.task.channel)
    && (scope.repositories.includes("*") || Boolean(record.task.event.repository && scope.repositories.includes(record.task.event.repository)));
}

function category(error?: string): string | undefined {
  if (!error) return undefined;
  if (/timeout|timed out|超时/i.test(error)) return "timeout";
  if (/429|rate.?limit|限流/i.test(error)) return "rate_limited";
  if (/401|403|unauthorized|forbidden|signature/i.test(error)) return "authentication_or_permission";
  return "unclassified";
}

function project(record: NotificationTaskRecord) {
  return { id: record.task.id, eventId: record.task.event.id, eventType: record.task.event.type,
    repository: record.task.event.repository, channel: record.task.channel, status: record.status,
    attemptsMade: record.attemptsMade, createdAt: record.task.createdAt, updatedAt: record.updatedAt,
    queuedAt: record.queuedAt, completedAt: record.completedAt, errorCategory: category(record.lastError),
    deliveries: (record.deliveries ?? []).slice(-10).map(delivery => ({ attempt: delivery.attempt,
      status: delivery.status, recordedAt: delivery.recordedAt, errorCategory: category(delivery.error) })) };
}

export class AgentTools {
  constructor(private readonly capabilities: CapabilityRegistry) {}

  describe(scope: AgentScope) {
    return [
      { name: "notification_failures", description: "Read a bounded recent failure sample in one authorized channel. Includes enqueue failures; filtered by repository scope. Not an exhaustive search.",
        parameters: { channel: scope.channels, limit: "integer 1..20, default 10" } },
      { name: "notification_task", description: "Read one authorized notification task and up to ten stored delivery attempts. Raw errors and message bodies are omitted.",
        parameters: { id: "notification task ID" } },
    ];
  }

  async execute(name: string, input: unknown, scope: AgentScope, signal: AbortSignal): Promise<unknown> {
    signal.throwIfAborted();
    const value = object(input);
    if (name === "notification_failures") {
      exactKeys(value, ["channel", "limit"]);
      if (typeof value.channel !== "string" || !scope.channels.includes(value.channel)) throw new AgentError("tool_not_allowed", 403);
      const limit = value.limit ?? 10;
      if (!Number.isInteger(limit) || (limit as number) < 1 || (limit as number) > 20) throw new AgentError("invalid_tool_arguments");
      const records = await this.capabilities.invoke("notifications.failures.list", { channel: value.channel, limit }, { signal }) as NotificationTaskRecord[];
      return { sampled: true, limit, tasks: records.filter(record => authorized(record, scope)).map(project) };
    }
    if (name === "notification_task") {
      exactKeys(value, ["id"]);
      if (typeof value.id !== "string" || !value.id || value.id.length > 256) throw new AgentError("invalid_tool_arguments");
      let record: NotificationTaskRecord;
      try { record = await this.capabilities.invoke("notifications.tasks.get", { id: value.id }, { signal }) as NotificationTaskRecord; }
      catch { throw new AgentError("task_unavailable", 404); }
      if (!authorized(record, scope)) throw new AgentError("task_unavailable", 404);
      return project(record);
    }
    throw new AgentError("tool_not_allowed", 403);
  }
}
