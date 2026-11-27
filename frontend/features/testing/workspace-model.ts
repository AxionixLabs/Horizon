import { PROJECT_BUSINESSES } from "../../../src/release-testing/project-business.js";
import type { WorkflowBoard } from "../../../src/release-testing/types.js";
import { ALL_WORKSPACE, type WorkspaceScope } from "../../shared/workspace-scope.js";
import type { HeaderModel } from "../task-header/contracts.js";
import { projectStats, targetsForTask } from "./board-model.js";

export function resolveWorkspaceScope(board: WorkflowBoard, scope: WorkspaceScope): WorkspaceScope {
  if (scope.kind === "project" && !board.projects.some(project => project.id === scope.projectId)) return ALL_WORKSPACE;
  if (scope.kind === "business" && !PROJECT_BUSINESSES.some(business => business.id === scope.business)) return ALL_WORKSPACE;
  return scope;
}

export function selectWorkspace(board: WorkflowBoard, requestedScope: WorkspaceScope, requestedPlatform: string) {
  const scope = resolveWorkspaceScope(board, requestedScope);
  const project = scope.kind === "project" ? board.projects.find(project => project.id === scope.projectId) : undefined;
  const projects = board.projects.filter(project => scope.kind === "all" || (scope.kind === "project" ? project.id === scope.projectId : project.business === scope.business));
  const ids = new Set(projects.map(project => project.id));
  const items = scope.kind === "all" ? board.candidates : board.candidates.filter(task => ids.has(task.projectId));
  const targetIds = new Set(projects.flatMap(project => project.targets));
  const platforms = [...new Map(board.targets.filter(target => scope.kind === "all" ? target.enabled : targetIds.has(target.id)).map(target => [target.platform, target])).values()];
  const platform = platforms.some(target => target.platform === requestedPlatform) ? requestedPlatform : "";
  const targets = new Map(items.map(task => [task.id, new Set<string>(targetsForTask(board, task).map(target => target.platform))]));
  const visibleItems = platform ? items.filter(task => targets.get(task.id)!.has(platform)) : items;
  const platformCounts = new Map(platforms.map(target => [target.platform, items.filter(task => targets.get(task.id)!.has(target.platform)).length]));
  const title = project?.name ?? (scope.kind === "business" ? PROJECT_BUSINESSES.find(business => business.id === scope.business)!.label : "全部任务");
  return { scope, project, title, items, platforms, platform, platformCounts, visibleItems, stats: projectStats(board, visibleItems) };
}

export function createHeaderModel(board: Pick<WorkflowBoard, "projects" | "candidates">): HeaderModel {
  const byProject = new Map<string, WorkflowBoard["candidates"]>();
  for (const task of board.candidates) {
    const tasks = byProject.get(task.projectId) ?? [];
    tasks.push(task); byProject.set(task.projectId, tasks);
  }
  const projects = board.projects.map(project => {
    const tasks = byProject.get(project.id) ?? [];
    return {
      id: project.id, name: project.name, business: project.business, logoDataUrl: project.logoDataUrl,
      taskCount: tasks.length,
      blockedCount: tasks.filter(task => task.progressStatus === "blocked").length,
      pausedCount: tasks.filter(task => task.progressStatus === "paused").length,
      signals: tasks.slice(0, 24).map(task => ({ id: task.id, status: task.progressStatus === "blocked" || task.progressStatus === "paused" ? task.progressStatus : "normal" as const })),
    };
  });
  return { projects, taskCount: board.candidates.length, businesses: PROJECT_BUSINESSES.map(business => {
    const members = projects.filter(project => project.business === business.id);
    return { ...business, projectIds: members.map(project => project.id), taskCount: members.reduce((total, project) => total + project.taskCount, 0) };
  }) };
}
