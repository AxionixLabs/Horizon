import { WORKFLOW_PROGRESS_LABELS, type PlatformProgress } from "./types.js";

type Progress = Pick<PlatformProgress, "currentProgress" | "releaseState" | "progressStatus" | "blockers">;

/** Notification copy follows only the named platform's advancement gate. */
export function notificationStageText(progress: Progress | undefined, gate: { reason?: string }): { stage: string; summary: string; guidance?: string } {
  if (!progress) return { stage: "待确认", summary: "进度待确认", guidance: "请重新读取任务" };
  const stage = WORKFLOW_PROGRESS_LABELS[progress.currentProgress];
  if (progress.currentProgress === "release-flow") {
    if (progress.releaseState === "launched") return { stage: "已上线", summary: "已上线" };
    if (progress.releaseState === "report-preparation") return { stage: "报告准备", summary: "报告准备", guidance: "主责确认报告后申请签发" };
    if (progress.releaseState === "pending-signature") return { stage: "待签发", summary: "待签发", guidance: "主责已申请，等待管理员签发" };
    return { stage: "待发布", summary: "待发布", guidance: gate.reason ?? "测试通过，可发布" };
  }
  if (progress.currentProgress === "to-submit" || progress.currentProgress === "test-ready") return { stage, summary: stage };
  const summary = `${stage} · ${{ "in-progress": "进行中", completed: "已完成", blocked: "待修复", paused: "已暂停" }[progress.progressStatus]}`;
  if (progress.progressStatus === "blocked") return { stage, summary, guidance: "暂无法推进，待修复回归" };
  if (progress.progressStatus === "paused") return { stage, summary, guidance: "暂无法推进，等待恢复测试" };
  if (progress.progressStatus !== "completed") return { stage, summary };
  if (progress.blockers.length) return { stage, summary, guidance: "阻塞说明未解除，暂无法推进" };
  if (gate.reason) return { stage, summary, guidance: gate.reason };
  const guidance = progress.currentProgress === "test-running" ? "可推进至预发环境"
    : progress.currentProgress === "pre-release-running" ? "可推进至内测" : "可完成内测并准备报告";
  return { stage, summary, guidance };
}
