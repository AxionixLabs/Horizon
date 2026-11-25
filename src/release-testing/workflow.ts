import { supportsProgressStatus, WORKFLOW_STAGES, type PlatformProgress, type ReleaseCandidate, type StageCheckpoint } from "./types.js";

type Progress = PlatformProgress | ReleaseCandidate;
const releaseStates = ["pending-signature", "pending-release", "launched"] as const;

function rank(progress: Progress): number {
  const stage = WORKFLOW_STAGES.findIndex(item => item.id === progress.currentProgress);
  if (stage < 0) return -1;
  const release = progress.currentProgress === "release-flow" ? releaseStates.indexOf(progress.releaseState ?? "pending-signature") : 0;
  return release < 0 ? -1 : stage * 3 + release;
}

function normalizeLaunched(progress: Progress): void {
  if (String(progress.currentProgress) !== "launched") return;
  const checkpoint = (progress.checkpoints as Record<string, StageCheckpoint>).launched;
  progress.currentProgress = "release-flow";
  progress.releaseState = "launched";
  progress.progressStatus = "completed";
  progress.progressPercent = 100;
  progress.checkpoints["release-flow"] = { ...(progress.checkpoints["release-flow"] ?? { evidenceCount: 0 }), ...checkpoint, status: "passed" };
}

/** Derive the overview from the earliest stage; later platforms wait without being rewound. */
export function aggregatePlatformProgress(candidate: ReleaseCandidate): void {
  normalizeLaunched(candidate);
  const entries = candidate.linkedTargets.flatMap(id => candidate.targetProgress?.[id] ?? []);
  entries.forEach(normalizeLaunched);
  if (!entries.length) return;
  const earliest = Math.min(...entries.map(rank));
  const current = entries.filter(progress => rank(progress) === earliest);
  const first = current[0]!;
  candidate.currentProgress = first.currentProgress;
  candidate.releaseState = first.currentProgress === "release-flow" ? first.releaseState ?? "pending-signature" : undefined;
  candidate.progressStatus = candidate.releaseState === "launched" ? "completed"
    : current.some(progress => progress.progressStatus === "blocked") ? "blocked"
    : current.some(progress => progress.progressStatus === "paused") ? "paused"
    : current.every(progress => progress.progressStatus === "completed") ? "completed" : "in-progress";
  candidate.progressPercent = candidate.releaseState === "launched" ? 100
    : Math.min(...current.map(progress => progress.progressPercent ?? (progress.progressStatus === "completed" ? 100 : 0)));
  candidate.checkpoints = structuredClone(first.checkpoints);
  candidate.blockers = [...new Set(current.flatMap(progress => progress.blockers))];
  candidate.coverage = { done: entries.reduce((sum, progress) => sum + WORKFLOW_STAGES.filter(stage => progress.checkpoints[stage.id]?.status === "passed").length, 0), total: entries.length * WORKFLOW_STAGES.length };
}

/** Both the UI and the write path use the same advancement gate. */
export function workflowAdvanceState(candidate: ReleaseCandidate) {
  const platforms = candidate.linkedTargets.flatMap(targetId => {
    const progress = candidate.targetProgress?.[targetId];
    return progress ? [{ targetId, progress }] : [];
  });
  const entries: Array<{ targetId?: string; progress: Progress }> = candidate.linkedTargets.length ? platforms : [{ progress: candidate }];
  const earliest = Math.min(...entries.map(entry => rank(entry.progress)));
  const current = entries.filter(entry => rank(entry.progress) === earliest);
  const progress = current[0]?.progress ?? candidate;
  let reason: string | undefined;
  if (platforms.length !== candidate.linkedTargets.length) reason = "任务平台进度数据不完整，请先刷新任务";
  else if (entries.some(entry => rank(entry.progress) < 0)) reason = "任务阶段数据无效，请先检查平台进度";
  else if (progress.currentProgress === "release-flow") {
    if (progress.releaseState === "launched") reason = "任务已上线";
    else if (progress.releaseState !== "pending-release") reason = "测试报告尚未完成管理员和超管签发";
  } else if (supportsProgressStatus(progress.currentProgress)) {
    if (current.some(entry => entry.progress.progressStatus === "blocked")) reason = "请先处理当前阶段所有平台的待修复项";
    else if (current.some(entry => entry.progress.progressStatus === "paused")) reason = "请先恢复当前阶段所有已暂停的平台";
    else if (current.some(entry => entry.progress.progressStatus !== "completed")) reason = "当前阶段的所有平台都完成后才能整体推进";
  }
  return { current, progress: progress.currentProgress, releaseState: progress.releaseState, reason };
}
