import { PROJECT_BUSINESSES } from "../../../src/release-testing/project-business.js";
import { supportsProgressStatus, type ReleaseCandidate, type WorkflowBoard } from "../../../src/release-testing/types.js";
import type { HeaderModel, HeaderProject } from "../task-header/contracts.js";
import { createHeaderVisualIdentity } from "../task-header/visual-identity.js";

/** Overview progress is the earliest platform stage and can hide later platforms.
 * Only the task's currently linked platforms contribute display signals.
 */
function taskSignals(task: ReleaseCandidate) {
  const platforms = task.linkedTargets.flatMap(id => task.targetProgress?.[id] ?? []);
  return {
    blocked: platforms.some(platform => supportsProgressStatus(platform.currentProgress) && platform.progressStatus === "blocked"),
    paused: platforms.some(platform => supportsProgressStatus(platform.currentProgress) && platform.progressStatus === "paused"),
    pendingSignature: platforms.some(platform => platform.currentProgress === "release-flow" && platform.releaseState === "pending-signature"),
  };
}

/** The only task-to-scene adapter. It neither fetches data nor exposes mutations,
 * people, attachments or report contents. Counts are tasks, not platform counts.
 */
export function createHeaderModel(board: Pick<WorkflowBoard, "projects" | "candidates">): HeaderModel {
  const byProject = new Map<string, ReleaseCandidate[]>();
  for (const task of board.candidates) {
    const tasks = byProject.get(task.projectId) ?? [];
    tasks.push(task); byProject.set(task.projectId, tasks);
  }
  const projects: HeaderProject[] = board.projects.map(project => {
    const tasks = byProject.get(project.id) ?? [];
    const signals = tasks.map(task => ({ id: task.id, ...taskSignals(task) }));
    return {
      id: project.id, name: project.name, business: project.business, logoDataUrl: project.logoDataUrl,
      visualIdentity: createHeaderVisualIdentity(project.id),
      taskCount: tasks.length,
      blockedCount: signals.filter(task => task.blocked).length,
      pausedCount: signals.filter(task => task.paused).length,
      pendingSignatureCount: signals.filter(task => task.pendingSignature).length,
      signals: signals.slice(0, 24).map(task => ({ id: task.id, status: task.blocked ? "blocked" : task.paused ? "paused" : "normal" })),
    };
  });
  return { projects, taskCount: board.candidates.length, businesses: PROJECT_BUSINESSES.map(business => {
    const members = projects.filter(project => project.business === business.id);
    return { ...business, projectIds: members.map(project => project.id), taskCount: members.reduce((total, project) => total + project.taskCount, 0) };
  }) };
}
