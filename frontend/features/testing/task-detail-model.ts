import { taskWorkflow } from "../../../src/release-testing/workflow-profiles.js";
import type { EvidenceRecord, PlatformProgress, PlatformSubmission, PlatformTesting, PlatformSelfTesting, ReleaseCandidate, RequirementContent, TaskAssignees, WorkflowBoard, WorkflowProgress, WorkflowProgressStatus } from "../../../src/release-testing/types.js";
import { WORKFLOW_PROGRESS_LABELS } from "../../../src/release-testing/types.js";
import { taskProgressLabel } from "./board-model.js";

export interface Draft {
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
export type DetailRecord = { kind: EvidenceRecord["kind"] | "stage" | "current-stage" | "correction"; title: string; meta: string; date?: string };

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
  return { progress: progress.currentProgress, progressStatus: progress.progressStatus, progressPercent: progress.progressPercent ?? (progress.progressStatus === "completed" ? 100 : 0), blockers: progress.blockers.join("；"),
    plannedCompletionDate: task.plannedCompletionDate ?? "", actualCompletionDate: task.actualCompletionDate ?? "",
    ...(task.assignees ? { assignees: { ...task.assignees, supportIds: [...task.assignees.supportIds], relatedIds: [...task.assignees.relatedIds] } } : {}) };
}

export function fingerprint(draft: Draft) {
  return JSON.stringify(draft);
}

export function recordsFor(board: WorkflowBoard, task: ReleaseCandidate, platformProgress: Pick<ReleaseCandidate, "currentProgress" | "checkpoints"> | PlatformProgress = task, targetId = ""): DetailRecord[] {
  const profile = taskWorkflow(task, board.projects);
  const stages: DetailRecord[] = profile.stages.filter(stage => stage.selectable !== false && (platformProgress.checkpoints[stage.id]?.status === "passed" || stage.id === platformProgress.currentProgress)).reverse().map(stage => ({
    kind: stage.id === platformProgress.currentProgress ? "current-stage" as const : "stage" as const,
    title: stage.label,
    meta: stage.id === platformProgress.currentProgress ? "当前阶段" : "阶段已完成",
    date: platformProgress.checkpoints[stage.id]?.decidedAt,
  }));
  const corrections: DetailRecord[] = (task.stageCorrections ?? []).filter(value => value.targetId === targetId).reverse().map(value => ({
    kind: "correction", title: `阶段调整：${taskProgressLabel(board, value.before, profile)} → ${profile.stages.find(stage => stage.id === value.progress)?.label ?? WORKFLOW_PROGRESS_LABELS[value.progress]}`,
    meta: `${value.actor.displayName} · ${value.reason}`, date: value.createdAt,
  }));
  return corrections.concat(stages, board.evidence.filter(value => value.candidateId === task.id).map(value => ({ kind: value.kind, title: value.title, meta: `${profile.stages.find(stage => stage.id === value.stage)?.label ?? WORKFLOW_PROGRESS_LABELS[value.stage]} · 证据`, date: value.createdAt })));
}

