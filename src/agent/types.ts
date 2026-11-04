export interface AgentScope {
  channels: string[];
  repositories: string[];
}

export interface AgentClient extends AgentScope {
  id: string;
  token: string;
}

export type AgentDecision =
  | { type: "tool"; name: string; arguments: Record<string, unknown> }
  | { type: "final"; summary: string; evidence: number[]; outcome: "answered" | "incomplete" };

export interface AgentStep {
  number: number;
  decision: AgentDecision;
  result?: unknown;
  error?: string;
}

export interface AgentRun {
  id: string;
  clientId: string;
  keyHash: string;
  requestHash: string;
  scope: AgentScope;
  status: "queued" | "running" | "succeeded" | "incomplete" | "failed" | "cancelled";
  phase: "ready" | "model_pending" | "tool_pending";
  goal: string;
  context: { notificationTaskId?: string };
  createdAt: string;
  updatedAt: string;
  deadlineAt: string;
  rounds: number;
  usage: { inputTokens: number; outputTokens: number; totalTokens: number; incomplete: boolean };
  steps: AgentStep[];
  result?: Extract<AgentDecision, { type: "final" }>;
  error?: string;
}

export class AgentError extends Error {
  constructor(readonly code: string, readonly status = 400) { super(code); }
}

export function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new AgentError("invalid_input");
  return value as Record<string, unknown>;
}

export function exactKeys(value: Record<string, unknown>, keys: string[]): void {
  if (Object.keys(value).some(key => !keys.includes(key))) throw new AgentError("invalid_input");
}

export function sameScope(left: AgentScope, right: AgentScope): boolean {
  return JSON.stringify([...left.channels].sort()) === JSON.stringify([...right.channels].sort())
    && JSON.stringify([...left.repositories].sort()) === JSON.stringify([...right.repositories].sort());
}
