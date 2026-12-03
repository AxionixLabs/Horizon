import { supportsProgressStatus, type PlatformProgress, type ReleaseCandidate } from "./types.js";
import { workflowProfile, type WorkflowProfile } from "./workflow-profiles.js";

type Progress = PlatformProgress | ReleaseCandidate;

/** A platform's gate never depends on the stage or status of its siblings. */
export function platformAdvanceState(candidate: ReleaseCandidate, targetId: string, profile: WorkflowProfile = workflowProfile()) {
  const progress = candidate.targetProgress?.[targetId];
  let reason: string | undefined;
  if (!candidate.assignees?.ownerId) reason = "请先指定任务主责";
  else if (!targetId || !candidate.linkedTargets.includes(targetId)) reason = "请指定任务内需要推进的平台";
  else if (!progress) reason = "任务平台进度数据无效，请先检查任务";
  else if (rank(progress, profile) < 0) reason = "当前阶段不适用于此业务，请由超管调整至业务流程内的阶段";
  else if (progress.currentProgress === "release-flow") {
    if (progress.releaseState === "launched") reason = "当前平台已上线";
    else if (progress.releaseState !== "pending-release") reason = profile.reports ? "当前平台的测试报告尚未完成签发" : "此业务无需报告，请由超管调整回业务流程";
  } else if (supportsProgressStatus(progress.currentProgress)) {
    if (progress.progressStatus === "blocked") reason = "请先处理当前平台的待修复项";
    else if (progress.progressStatus === "paused") reason = "当前平台已暂停，请先恢复";
    else if (progress.progressStatus !== "completed") reason = "当前平台阶段尚未完成，请先标记为已完成";
    else if (progress.blockers.length) reason = "请先清除当前平台的阻塞说明";
  }
  return { progress, reason };
}
const releaseStates = ["report-preparation", "pending-signature", "pending-release", "launched"] as const;

function rank(progress: Progress, profile: WorkflowProfile): number {
  const stage = profile.stages.findIndex(item => item.id === progress.currentProgress);
  if (stage < 0) return -1;
  const release = progress.currentProgress === "release-flow" ? releaseStates.findIndex(state => state === progress.releaseState) : 0;
  return release < 0 ? -1 : stage * releaseStates.length + release;
}

/** Derive the overview from the earliest stage; a read-only projection for statistics. */
export function aggregatePlatformProgress(candidate: ReleaseCandidate, profile: WorkflowProfile = workflowProfile()): void {
  const entries = candidate.linkedTargets.flatMap(id => candidate.targetProgress?.[id] ?? []);
  if (!entries.length) return;
  const earliest = Math.min(...entries.map(progress => rank(progress, profile)));
  const current = entries.filter(progress => rank(progress, profile) === earliest);
  const first = current[0]!;
  candidate.currentProgress = first.currentProgress;
  candidate.releaseState = first.currentProgress === "release-flow" ? first.releaseState : undefined;
  candidate.progressStatus = candidate.releaseState === "launched" ? "completed"
    : current.some(progress => progress.progressStatus === "blocked") ? "blocked"
    : current.some(progress => progress.progressStatus === "paused") ? "paused"
    : current.every(progress => progress.progressStatus === "completed") ? "completed" : "in-progress";
  candidate.progressPercent = candidate.releaseState === "launched" ? 100
    : Math.min(...current.map(progress => progress.progressPercent ?? (progress.progressStatus === "completed" ? 100 : 0)));
  candidate.checkpoints = structuredClone(first.checkpoints);
  candidate.blockers = [...new Set(current.flatMap(progress => progress.blockers))];
  candidate.coverage = { done: entries.reduce((sum, progress) => sum + profile.stages.filter(stage => progress.checkpoints[stage.id]?.status === "passed").length, 0), total: entries.length * profile.stages.length };
}
