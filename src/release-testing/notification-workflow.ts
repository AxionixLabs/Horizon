import { nextWorkflowStage, workflowProfile, type WorkflowProfile } from "./workflow-profiles.js";
import { supportsProgressStatus, WORKFLOW_PROGRESS_LABELS, type PlatformProgress } from "./types.js";
import { workflowStatusLabels } from "./workflow-labels.js";

type Progress = Pick<PlatformProgress, "currentProgress" | "releaseState" | "progressStatus" | "blockers">;

/** Notification copy follows only the named platform's advancement gate. */
export function notificationStageText(progress: Progress | undefined, gate: { reason?: string }, profile: WorkflowProfile = workflowProfile()): { stage: string; summary: string; guidance?: string } {
  if (!progress) return { stage: "待确认", summary: "进度待确认", guidance: "请重新读取任务" };
  const stage = profile.stages.find(stage => stage.id === progress.currentProgress)?.label ?? WORKFLOW_PROGRESS_LABELS[progress.currentProgress];
  if (progress.currentProgress === "release-flow") {
    if (progress.releaseState === "launched") return { stage: "已上线", summary: "已上线" };
    if (profile.reports && progress.releaseState === "report-preparation") return { stage: "报告准备", summary: "报告准备", guidance: "生成报告并申请签发" };
    if (profile.reports && progress.releaseState === "pending-signature") return { stage: "待签发", summary: "待签发", guidance: "已申请签发，等待管理员签发" };
    return { stage: "待发布", summary: "待发布", guidance: gate.reason ?? (profile.testing ? "测试通过，可发布" : "自测通过，可发布") };
  }
  if (!supportsProgressStatus(progress.currentProgress)) return { stage, summary: stage };
  const status = workflowStatusLabels(progress.currentProgress)[progress.progressStatus];
  const summary = stage === status ? stage : `${stage} · ${status}`;
  if (progress.progressStatus === "blocked") return { stage, summary, guidance: "暂无法推进，待修复回归" };
  if (progress.progressStatus === "paused") return { stage, summary, guidance: progress.currentProgress === "self-testing" ? "暂无法推进，等待恢复自测" : profile.testing ? "暂无法推进，等待恢复测试" : "暂无法推进，等待恢复开发" };
  if (progress.progressStatus !== "completed") return { stage, summary };
  if (progress.blockers.length) return { stage, summary, guidance: "阻塞说明未解除，暂无法推进" };
  if (gate.reason) return { stage, summary, guidance: gate.reason };
  const next = nextWorkflowStage(profile, progress.currentProgress);
  const guidance = next?.id === "release-flow" ? profile.reports ? "可完成内测并准备报告" : "可推进至待发布，由管理员确认上线"
    : next ? `可推进至${next.id === "pre-release-running" ? "预发环境" : next.label}` : undefined;
  return { stage, summary, guidance };
}
