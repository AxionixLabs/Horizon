import type { PlatformProgress, ReleaseCandidate, WorkflowProgress } from "../../../src/release-testing/types.js";
import type { WorkflowProfile } from "../../../src/release-testing/workflow-profiles.js";

type TestingProgress = Pick<PlatformProgress, "currentProgress" | "progressStatus" | "progressPercent">;

export function isTestingStage(stage: WorkflowProgress): boolean {
  return ["test-running", "pre-release-running", "install-running", "self-testing"].includes(stage);
}

/** Equal-weight testing stages only: preparation, development, reports and launch add no weight. */
export function platformTestingPercent(progress: TestingProgress | undefined, profile: WorkflowProfile): number {
  if (!progress) return 0;
  const current = profile.stages.findIndex(stage => stage.id === progress.currentProgress);
  const stages = profile.stages.flatMap((stage, index) => isTestingStage(stage.id) ? [index] : []);
  if (current < 0 || !stages.length) return 0;
  const entered = progress.progressPercent ?? 0;
  const percent = progress.progressStatus === "completed" ? 100 : Number.isFinite(entered) ? Math.max(0, Math.min(100, entered)) : 0;
  return stages.reduce((sum, index) => sum + (index < current ? 100 : index === current ? percent : 0), 0) / stages.length;
}

/** Average all linked platforms before rounding; filtering the view does not change the denominator. */
export function taskTestingPercent(task: Pick<ReleaseCandidate, "linkedTargets"> & { targetProgress?: Readonly<Record<string, TestingProgress>> }, profile: WorkflowProfile): number {
  const ids = [...new Set(task.linkedTargets)];
  return ids.length ? Math.round(ids.reduce((sum, id) => sum + platformTestingPercent(task.targetProgress?.[id], profile), 0) / ids.length) : 0;
}
