export type EventType = "push" | "pull_request" | "pipeline" | "test_run" | "release" | "qa_digest" | "qa_web_digest" | "web_tasks" | "publication_review" | "zentao_bug_created" | "zentao_bug_updated" | "task_assignment" | "task_notification" | "phone_loan" | "overtime_reminder";

export type EventSource = "github" | "gitlab" | "jenkins" | "api" | "zentao" | "dingtalk_table";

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
