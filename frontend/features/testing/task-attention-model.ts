import { taskWorkflow, workflowProfile, profileAllowsStage, type WorkflowProfile } from "../../../src/release-testing/workflow-profiles.js";
import { supportsProgressStatus, type ReleaseCandidate, type WorkflowBoard } from "../../../src/release-testing/types.js";
import { platformAdvanceState } from "../../../src/release-testing/workflow.js";

export const ATTENTION_LABELS = { blocked: "待修复", paused: "已暂停", ready: "待推进" } as const;
export type AttentionKind = keyof typeof ATTENTION_LABELS;

/** Shared by the queue and the scene projection. Never infer signals from the overview. */
export function taskAttention(task: ReleaseCandidate, profile: WorkflowProfile = workflowProfile()) {
  return [...new Set(task.linkedTargets)].flatMap(targetId => {
    const progress = task.targetProgress?.[targetId];
    if (!progress || !profileAllowsStage(profile, progress.currentProgress) || !supportsProgressStatus(progress.currentProgress)) return [];
    const kind: AttentionKind | undefined = (progress.progressStatus === "blocked"
      || (progress.progressStatus === "completed" && progress.blockers.length > 0)) ? "blocked"
      : progress.progressStatus === "paused" ? "paused"
      : progress.progressStatus === "completed" && !platformAdvanceState(task, targetId, profile).reason ? "ready" : undefined;
    return kind ? [{ targetId, kind, progress }] : [];
  });
}

export function attentionQueue(board: WorkflowBoard, tasks: readonly ReleaseCandidate[], platform = "") {
  const rank = { blocked: 0, paused: 1, ready: 2 };
  const targets = new Map(board.targets.map(target => [target.id, target]));
  return tasks.flatMap(task => {
    const signals = taskAttention(task, taskWorkflow(task, board.projects)).filter(signal => !platform || targets.get(signal.targetId)?.platform === platform);
    return signals.length ? [{ task, signals, rank: Math.min(...signals.map(signal => rank[signal.kind])) }] : [];
  }).sort((a, b) => a.rank - b.rank);
}

export type AttentionEntry = ReturnType<typeof attentionQueue>[number];
