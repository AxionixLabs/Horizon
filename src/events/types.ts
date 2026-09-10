export type EventType = "push" | "pull_request" | "pipeline" | "test_run" | "release";

export type EventSource = "github" | "gitlab" | "jenkins" | "api";

export interface DomainEvent<TPayload = unknown> {
  id: string;
  type: EventType;
  source: EventSource;
  occurredAt: string;
  repository?: string;
  branch?: string;
  actor?: string;
  commit?: string;
  dedupKey: string;
  payload: TPayload;
}
