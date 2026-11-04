import assert from "node:assert/strict";
import { setTimeout } from "node:timers/promises";
import { loadAgentConfig } from "../../src/agent/config.js";
import type { AgentDecision, AgentRun } from "../../src/agent/types.js";
import type { NotificationTaskRecord } from "../../src/notifications/types.js";
import { notificationTask } from "./notification-fixture.js";

export const agentClient = { id: "web", token: "test-agent-web-token-".repeat(3), channels: ["test"], repositories: ["ToolBox/RelayHub"] };
export const otherAgentClient = { id: "app", token: "test-agent-app-token-".repeat(3), channels: ["app"], repositories: ["*"] };
export const agentConfig = loadAgentConfig({ AGENT_ENABLED: "true", AGENT_CLIENTS_JSON: JSON.stringify([agentClient, otherAgentClient]) });
export const taskDecision: AgentDecision = { type: "tool", name: "notification_task", arguments: { id: "task-1" } };
export const finalDecision: AgentDecision = { type: "final", summary: "任务已入队，尚未确认送达。", evidence: [1], outcome: "answered" };

export function agentTask(): NotificationTaskRecord {
  return { task: { ...notificationTask(), event: { ...notificationTask().event, repository: "ToolBox/RelayHub" } },
    status: "queued", attemptsMade: 1, updatedAt: new Date().toISOString(),
    lastError: "timeout https://private.example/?key=secret", deliveries: [{ attempt: 1, status: "failed",
      error: "timeout private-secret", recordedAt: new Date().toISOString(),
      result: { channel: "test", status: "failed", sentAt: new Date().toISOString(), error: "private-secret" } }] };
}

export async function until<T>(read: () => Promise<T>, done: (value: T) => boolean): Promise<T> {
  for (let attempt = 0; attempt < 200; attempt++) {
    const value = await read();
    if (done(value)) return value;
    await setTimeout(5);
  }
  assert.fail("agent state did not settle");
}

export const terminal = (run: Pick<AgentRun, "status"> | undefined) => Boolean(run && !["queued", "running"].includes(run.status));
