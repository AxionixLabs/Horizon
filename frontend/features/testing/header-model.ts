import { taskWorkflow, type WorkflowProfile } from "../../../src/release-testing/workflow-profiles.js";
import { PROJECT_BUSINESSES } from "../../../src/release-testing/project-business.js";
import { BUILTIN_APPLICATION_IDS } from "../../../src/release-testing/application-settings.js";
import type { ReleaseCandidate, WorkflowBoard } from "../../../src/release-testing/types.js";
import type { HeaderModel, HeaderProject } from "../task-header/contracts.js";
import { createHeaderVisualIdentity } from "../task-header/visual-identity.js";
import { taskAttention } from "./task-attention-model.js";
import type { TaskOverview } from "../../../src/release-testing/task-catalog.js";

/** Overview progress is the earliest platform stage and can hide later platforms.
 * Only the task's currently linked platforms contribute display signals.
 */
function taskSignals(task: ReleaseCandidate, profile: WorkflowProfile) {
  const platforms = taskAttention(task, profile);
  return {
    blocked: platforms.some(platform => platform.kind === "blocked"),
    paused: platforms.some(platform => platform.kind === "paused"),
    ready: platforms.some(platform => platform.kind === "ready"),
  };
}

/** The only task-to-scene adapter. It exposes display fields, never mutations,
 * directory records, attachments or report contents. Counts are tasks, not platform counts.
 */
export function createHeaderModel(board: Pick<WorkflowBoard, "projects" | "candidates" | "applicationSettings" | "applicationTasks" | "personnel">, overview?: TaskOverview): HeaderModel {
  const byProject = new Map<string, ReleaseCandidate[]>();
  for (const task of board.candidates) {
    const tasks = byProject.get(task.projectId) ?? [];
    tasks.push(task); byProject.set(task.projectId, tasks);
  }
  const projects: HeaderProject[] = board.projects.map(project => {
    const launchUrl = board.applicationSettings?.projectUrls[project.id] ?? "";
    const ownerId = board.applicationSettings?.projectOwnerIds[project.id];
    const recent = board.applicationTasks?.find(task => task.projectId === project.id);
    const application = project.business === "productivity" ? {
      ownerName: board.personnel?.find(person => person.enabled && person.id === ownerId)?.name ?? "",
      ...(recent ? { recentTask: { title: recent.title, updatedAt: recent.updatedAt } } : {}),
    } : undefined;
    const aggregate = overview?.projects.find(value => value.id === project.id);
    if (aggregate) return { ...aggregate, name: project.name, business: project.business, logoDataUrl: project.logoDataUrl, planet: project.planet, launchUrl, ...(application ? { application } : {}), visualIdentity: createHeaderVisualIdentity(project.id) };
    const tasks = byProject.get(project.id) ?? [];
    const signals = tasks.map(task => ({ id: task.id, ...taskSignals(task, taskWorkflow(task, board.projects)) }));
    return {
      id: project.id, name: project.name, business: project.business, logoDataUrl: project.logoDataUrl, planet: project.planet, launchUrl, ...(application ? { application } : {}),
      visualIdentity: createHeaderVisualIdentity(project.id),
      taskCount: tasks.length,
      blockedCount: signals.filter(task => task.blocked).length,
      pausedCount: signals.filter(task => task.paused).length,
      readyCount: signals.filter(task => task.ready).length,
      attentionCount: signals.filter(task => task.blocked || task.paused || task.ready).length,
      signals: signals.slice(0, 24).map(task => ({ id: task.id, status: task.blocked ? "blocked" : task.paused ? "paused" : task.ready ? "ready" : "normal" })),
    };
  });
  const moduleApplications = Object.fromEntries(BUILTIN_APPLICATION_IDS.map(id => {
    const settings = board.applicationSettings?.modules?.[id];
    const project = projects.find(project => project.id === settings?.projectId && project.business === "productivity");
    return [id, { ownerName: board.personnel?.find(person => person.enabled && person.id === settings?.ownerId)?.name ?? "",
      ...(project?.application?.recentTask ? { recentTask: project.application.recentTask } : {}) }];
  }));
  return { projects, moduleApplications, blackHoleUrl: board.applicationSettings?.blackHoleUrl, blackHoleName: board.applicationSettings?.blackHoleName,
    supernovaUrl: board.applicationSettings?.supernovaUrl, supernovaName: board.applicationSettings?.supernovaName, taskCount: projects.reduce((sum, project) => sum + project.taskCount, 0), businesses: PROJECT_BUSINESSES.map(business => {
    const members = projects.filter(project => project.business === business.id);
    return { ...business, projectIds: members.map(project => project.id), taskCount: members.reduce((total, project) => total + project.taskCount, 0) };
  }) };
}
