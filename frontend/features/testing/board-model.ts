import type { ReleaseCandidate, WorkflowBoard, WorkflowProgress, WorkflowProgressStatus } from "../../../src/release-testing/types.js";
import { PLATFORM_ORDER } from "../../../src/release-testing/catalog.js";

export function movedIds(ids: readonly string[], source: string, target: string): string[] | undefined {
  const from = ids.indexOf(source), to = ids.indexOf(target);
  if (from < 0 || to < 0 || from === to || new Set(ids).size !== ids.length) return;
  const next = [...ids];
  next.splice(from, 1);
  next.splice(to, 0, source);
  return next;
}

export const progressLabel = (board: WorkflowBoard, value: WorkflowProgress) => board.stages.find(stage => stage.id === value)?.label ?? value;
export function progressClass(board: WorkflowBoard, value: WorkflowProgress, status: WorkflowProgressStatus) {
  return board.stages.find(stage => stage.id === value)?.selectable === false ? "disabled" : status === "blocked" ? "blocked" : value === "launched" || status === "completed" ? "completed" : "on-track";
}
export function progressClasses(board: WorkflowBoard, item: Pick<ReleaseCandidate, "checkpoints">) {
  return board.stages.map(stage => stage.selectable === false ? "disabled" : ({ passed: "passed", blocked: "blocked", "in-progress": "active", skipped: "", pending: "" }[item.checkpoints[stage.id]?.status ?? "pending"]));
}
export function projectStats(board: WorkflowBoard, items: ReleaseCandidate[]) {
  const completed = items.filter(item => item.currentProgress === "launched").length;
  const pending = items.filter(item => item.currentProgress !== "launched" && (item.progressStatus === "blocked" || item.currentProgress === "release-ready")).length;
  const total = items.length * board.stages.filter(stage => stage.selectable !== false).length;
  const passed = items.reduce((sum, item) => sum + progressClasses(board, item).filter(value => value === "passed").length, 0);
  return { completed, pending, active: items.length - completed - pending, progress: total ? Math.round(passed / total * 100) : 0 };
}
export function targetsForTask(board: WorkflowBoard, item: ReleaseCandidate) {
  const rank = (platform: string) => { const index = (PLATFORM_ORDER as readonly string[]).indexOf(platform); return index < 0 ? PLATFORM_ORDER.length : index; };
  return board.targets.filter(target => item.linkedTargets.includes(target.id)).sort((left, right) => rank(left.platform) - rank(right.platform) || left.name.localeCompare(right.name));
}
