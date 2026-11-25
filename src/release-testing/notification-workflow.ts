import { WORKFLOW_PROGRESS_LABELS, type PlatformProgress } from "./types.js";

type Progress = Pick<PlatformProgress, "currentProgress" | "releaseState" | "progressStatus" | "blockers">;

/** Notification copy follows the task's advancement gate, including other platforms. */
export function notificationStageText(progress: Progress, gate: { current: boolean; reason?: string }): { stage: string; summary: string; guidance?: string } {
  const stage = WORKFLOW_PROGRESS_LABELS[progress.currentProgress];
  if (progress.currentProgress === "release-flow") {
    if (progress.releaseState === "launched") return { stage: "已上线", summary: "已上线" };
    if (progress.releaseState !== "pending-release") return { stage: "待签发", summary: "内测完成，待签发", guidance: "等待管理员或超管签发测试报告" };
    return { stage: "待发布", summary: "待发布", guidance: !gate.current ? "等待其他平台完成发布前流程" : gate.reason ?? "测试通过，可发布" };
  }
  if (progress.currentProgress === "to-submit") return { stage, summary: stage, guidance: "等待提交测试" };
  if (progress.currentProgress === "test-ready") return { stage, summary: stage, guidance: "等待开始测试环境验证" };
  const summary = `${stage}${{ "in-progress": "进行中", completed: "已完成", blocked: "待修复", paused: "已暂停" }[progress.progressStatus]}`;
  if (progress.progressStatus === "blocked") return { stage, summary, guidance: "暂无法推进，修复并回归通过后再进入下一阶段" };
  if (progress.progressStatus === "paused") return { stage, summary, guidance: "暂无法推进，恢复测试后继续验证" };
  if (progress.progressStatus !== "completed") return { stage, summary, guidance: "完成本阶段测试后再推进" };
  if (progress.blockers.length) return { stage, summary, guidance: "仍有阻塞说明，请确认解决后再推进" };
  if (!gate.current) return { stage, summary, guidance: "等待其他平台完成前序阶段" };
  if (gate.reason) return { stage, summary, guidance: gate.reason };
  const guidance = progress.currentProgress === "test-running" ? "可推进至预发环境"
    : progress.currentProgress === "pre-release-running" ? "可推进至内测" : "可生成测试报告，进入签发";
  return { stage, summary, guidance };
}
