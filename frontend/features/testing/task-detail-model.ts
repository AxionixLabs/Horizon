import { taskWorkflow } from "../../../src/release-testing/workflow-profiles.js";
import { workflowStatusLabels } from "../../../src/release-testing/workflow-labels.js";
import type { TargetPlatformId } from "../../../src/release-testing/catalog.js";
import type { EvidenceRecord, PlatformSubmission, PlatformTesting, PlatformSelfTesting, ReleaseCandidate, RequirementContent, TaskAssignees, WorkflowBoard, WorkflowProgress, WorkflowProgressStatus } from "../../../src/release-testing/types.js";
import { WORKFLOW_PROGRESS_LABELS } from "../../../src/release-testing/types.js";
import { taskProgressLabel } from "./board-model.js";

export interface Draft {
  title: string;
  priority: ReleaseCandidate["priority"];
  taskType: ReleaseCandidate["taskType"];
  progress: WorkflowProgress;
  progressStatus: WorkflowProgressStatus;
  progressPercent: number;
  blockers: string;
  plannedCompletionDate: string;
  actualCompletionDate: string;
  assignees?: TaskAssignees;
}

export type Library = "records" | "files" | "plan" | "requirement";
export type View = "execute" | "self-test" | Library;
export type DetailRecord = { id: string; kind: EvidenceRecord["kind"] | "correction"; title: string; meta: string; date?: string;
  scope?: string; actor?: string; platform?: TargetPlatformId; changes?: Array<{ label: string; before: string; after: string }>; note?: string };

export function contentFingerprint({ requirement, submissions, testing, selfTesting }: { requirement: RequirementContent; submissions: Record<string, PlatformSubmission>; testing: Record<string, PlatformTesting>; selfTesting?: Record<string, PlatformSelfTesting> }) {
  return JSON.stringify({ requirement, submissions, testing, selfTesting });
}

export const pageSizes = { records: 7, files: 6 } as const;

export function dateLabel(value?: string) {
  if (!value || !Number.isFinite(Date.parse(value))) return "";
  return new Intl.DateTimeFormat("zh-CN", { timeZone: "Asia/Shanghai", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(value));
}

export function requirementForEditor(value?: RequirementContent): RequirementContent {
  const summary = value?.summary?.trim() ?? "";
  const sourceUrl = value?.sourceUrl?.trim() ?? "";
  const content = summary && sourceUrl && !summary.includes(sourceUrl) ? `${summary}\n${sourceUrl}` : summary || sourceUrl;
  return { source: "text", ...(content ? { summary: content } : {}), ...(value?.updatedAt ? { updatedAt: value.updatedAt } : {}) };
}

export function draftFor(task: ReleaseCandidate, targetId = ""): Draft {
  const progress = targetId ? task.targetProgress?.[targetId] ?? task : task;
  return { title: task.title, priority: task.priority, taskType: task.taskType, progress: progress.currentProgress, progressStatus: progress.progressStatus, progressPercent: progress.progressPercent ?? (progress.progressStatus === "completed" ? 100 : 0), blockers: progress.blockers.join("；"),
    plannedCompletionDate: task.plannedCompletionDate ?? "", actualCompletionDate: task.actualCompletionDate ?? "",
    ...(task.assignees ? { assignees: { ...task.assignees, supportIds: [...task.assignees.supportIds], relatedIds: [...task.assignees.relatedIds] } } : {}) };
}

export function fingerprint(draft: Draft) {
  return JSON.stringify(draft);
}

export function recordsFor(board: WorkflowBoard, task: ReleaseCandidate, targetId = ""): DetailRecord[] {
  const profile = taskWorkflow(task, board.projects);
  const corrections: DetailRecord[] = (task.stageCorrections ?? []).filter(value => value.targetId === targetId).map(value => ({
    id: value.id, kind: "correction", title: "调整阶段", actor: value.actor.displayName, scope: "当前平台",
    meta: `${taskProgressLabel(board, value.before, profile)} → ${profile.stages.find(stage => stage.id === value.progress)?.label ?? WORKFLOW_PROGRESS_LABELS[value.progress]}`,
    note: value.reason, date: value.createdAt,
  }));
  const evidence: DetailRecord[] = board.evidence.filter(value => value.candidateId === task.id && (!value.targetId || value.targetId === targetId)).map(value => {
    const activity = value.activity;
    const base = { id: value.id, kind: value.kind, title: value.title, date: value.createdAt };
    if (!activity) return { ...base, meta: `${profile.stages.find(stage => stage.id === value.stage)?.label ?? WORKFLOW_PROGRESS_LABELS[value.stage]} · 证据` };
    if (activity.type === "title" || activity.type === "priority" || activity.type === "taskType") return { ...base, actor: activity.actor.name, scope: "整个任务", meta: `${activity.before} → ${activity.after}`,
      changes: [{ label: ({ title: "任务名称", priority: "优先级", taskType: "任务类型" })[activity.type], before: activity.before, after: activity.after }] };
    if (activity.type === "owner") return { ...base, actor: activity.actor.name, scope: "整个任务", meta: `${activity.before.name || "未分配"} → ${activity.after.name || "未分配"}`,
      changes: [{ label: "任务主责", before: activity.before.name || "未分配", after: activity.after.name || "未分配" }] };
    const { before, after } = activity;
    const beforeStatus = workflowStatusLabels(before.stage)[before.status], afterStatus = workflowStatusLabels(after.stage)[after.status];
    const changes = [
      ...(before.stageLabel !== after.stageLabel ? [{ label: "阶段", before: before.stageLabel, after: after.stageLabel }] : []),
      ...(activity.type !== "advance" && before.status !== after.status ? [{ label: "状态", before: beforeStatus, after: afterStatus }] : []),
      ...(activity.type !== "advance" && before.percent !== after.percent ? [{ label: "进度", before: `${before.percent}%`, after: `${after.percent}%` }] : []),
      ...(JSON.stringify(before.blockers) !== JSON.stringify(after.blockers) ? [{ label: before.status === "paused" || after.status === "paused" ? "暂停原因" : "阻塞说明", before: before.blockers.join("；") || "无", after: after.blockers.join("；") || "无" }] : []),
    ];
    const meta = activity.type === "advance" ? `${before.stageLabel} → ${after.stageLabel}`
      : `${before.percent === after.percent ? `${after.percent}%` : `${before.percent}% → ${after.percent}%`} · ${before.status === after.status ? afterStatus : `${beforeStatus} → ${afterStatus}`}${after.blockers.length ? ` · ${after.blockers.join("；")}` : ""}`;
    return { ...base, actor: activity.actor.name, scope: `${activity.platformLabel} · ${after.stageLabel}`, platform: activity.platform,
      meta, changes, note: activity.note };
  });
  return corrections.concat(evidence).sort((a, b) => (b.date ?? "").localeCompare(a.date ?? "") || b.id.localeCompare(a.id));
}

