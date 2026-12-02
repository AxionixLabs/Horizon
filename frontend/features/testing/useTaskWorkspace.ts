import { taskStageOptions } from "../../../src/release-testing/task-catalog.js";
import { useMemo, useSyncExternalStore } from "react";
import type { TaskQuery, TaskWorkspaceBoard } from "../../../src/release-testing/task-catalog.js";
import { PROJECT_BUSINESSES } from "../../../src/release-testing/project-business.js";
import { ALL_WORKSPACE, type WorkspaceScope } from "../../shared/workspace-scope.js";
import { createHeaderModel } from "./header-model.js";
import type { BoardStore } from "./board-store.js";

/** The server owns the result set; scope changes never filter a single page locally. */
export function useTaskWorkspace(board: TaskWorkspaceBoard, store: BoardStore, notify: (message: string, error?: boolean) => void) {
  const { query, loading, error } = useSyncExternalStore(store.subscribe, store.getSnapshot);
  const change = (next: Partial<TaskQuery>) => { void store.setQuery({ page: 1, ...next }).catch(error => notify(error instanceof Error ? error.message : "任务读取失败", true)); };
  const project = board.projects.find(project => project.id === query.projectId);
  const business = PROJECT_BUSINESSES.find(business => business.id === query.business);
  const scope: WorkspaceScope = project ? { kind: "project", projectId: project.id } : business ? { kind: "business", business: business.id } : ALL_WORKSPACE;
  const projects = board.projects.filter(item => (!query.projectId || item.id === query.projectId) && (!query.business || item.business === query.business));
  const targetIds = new Set(projects.flatMap(project => project.targets));
  const platforms = [...new Map(board.targets.filter(target => targetIds.has(target.id)).map(target => [target.platform, target])).values()];
  const headerModel = useMemo(() => createHeaderModel(board, board.taskOverview), [board.projects, board.taskOverview, board.applicationSettings, board.applicationTasks, board.personnel]);
  return { query, loading, error, change, project, scope, headerModel, platforms, title: project?.name ?? business?.label ?? "全部任务",
    selectScope: (scope: WorkspaceScope) => {
      const projectId = scope.kind === "project" ? scope.projectId : "", business = scope.kind === "business" ? scope.business : "";
      change({ projectId, business, platform: "", stage: taskStageOptions(board.projects, projectId, business).some(option => option.value === query.stage) ? query.stage : "" });
    },
    selectPlatform: (platform: string) => change({ platform }),
  };
}
