export type EventType = "push" | "pull_request" | "pipeline" | "test_run" | "release" | "qa_digest" | "qa_web_digest" | "web_tasks" | "publication_review" | "weekly_report" | "weekly_report_mcp_failure" | "zentao_bug_created" | "zentao_bug_updated" | "zentao_task_created";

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
