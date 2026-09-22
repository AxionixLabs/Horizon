import { randomUUID } from "node:crypto";
import type { DomainEvent } from "./types.js";
import type { FailureEvidence } from "../pipeline/evidence.js";
import type { AiSummary } from "../ai/summary.js";

export interface PipelineFailurePayload {
  pipelineId: number;
  repository: string;
  projectName: string;
  branch: string;
  commit: string;
  summary: string;
  actor: string;
  pipelineUrl: string;
  commitUrl: string;
  failures: string[];
  jobs?: Array<{ id: number; name: string; stage: string; url: string }>;
  evidence?: FailureEvidence[];
  evidenceStatus?: "complete" | "partial" | "missing";
  aiSummary?: AiSummary;
  occurredAt: string;
}

export class InvalidPipelineEventError extends Error {}

/** NEEWER 只接收失败结果，通知与存储均不包含流水线变量。 */
export function normalizePipelineFailure(payload: unknown): DomainEvent<PipelineFailurePayload> | undefined {
  const object = (value: unknown): Record<string, unknown> => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
  const text = (value: unknown, fallback = ""): string => typeof value === "string" && value.trim() ? value.trim().slice(0, 1000) : fallback;
  const body = object(payload);
  const attributes = object(body.object_attributes);
  if (attributes.status !== "failed") return undefined;
  const project = object(body.project), commit = object(body.commit), actor = object(body.user);
  const repository = text(project.path_with_namespace);
  const sha = text(attributes.sha);
  const id = attributes.id;
  let projectUrl: URL;
  try { projectUrl = new URL(text(project.web_url)); }
  catch { throw new InvalidPipelineEventError("NEEWER 流水线项目链接无效。"); }
  if (!repository || !Number.isSafeInteger(id) || Number(id) < 1 || !/^[a-f0-9]{40,64}$/.test(sha)
    || !["http:", "https:"].includes(projectUrl.protocol) || projectUrl.username || projectUrl.password || projectUrl.search || projectUrl.hash) {
    throw new InvalidPipelineEventError("NEEWER 流水线失败事件元数据无效。");
  }
  const occurredAt = text(attributes.finished_at, new Date().toISOString());
  if (!Number.isFinite(Date.parse(occurredAt))) throw new InvalidPipelineEventError("NEEWER 流水线完成时间无效。");
  const jobs = Array.isArray(body.builds) ? body.builds.map(object) : [];
  const reasons: Record<string, string> = { script_failure: "脚本执行失败", runner_system_failure: "Runner 执行异常", stuck_or_timeout_failure: "执行超时" };
  const failures = jobs.filter((job) => job.status === "failed" && job.allow_failure !== true).slice(0, 5)
    .map((job) => `${text(job.name, "构建任务")} · ${reasons[text(job.failure_reason)] ?? "执行失败"}`);
  const base = projectUrl.href.replace(/\/$/, "");
  const data: PipelineFailurePayload = {
    pipelineId: Number(id), repository, projectName: text(project.name, repository), branch: text(attributes.ref, "未提供分支"),
    commit: sha, summary: text(commit.title, text(commit.message, "请查看流水线执行记录")), actor: text(actor.name, "NEEWER 自动构建"),
    pipelineUrl: `${base}/-/pipelines/${id}`, commitUrl: `${base}/-/commit/${sha}`,
    failures, occurredAt,
    jobs: jobs.filter(job => job.status === "failed" && job.allow_failure !== true && Number.isSafeInteger(job.id) && Number(job.id) > 0).slice(0, 5)
      .map(job => ({ id: Number(job.id), name: text(job.name, "构建任务"), stage: text(job.stage, "unknown"), url: `${base}/-/jobs/${job.id}` })),
  };
  return { id: randomUUID(), type: "pipeline", source: "gitlab", occurredAt, repository, branch: data.branch,
    actor: data.actor, commit: sha, dedupKey: `gitlab:pipeline-failed:${repository}:${id}`, payload: data };
}
