import { releaseFlowHttp } from "./release-flow-http.js";
import type { WorkflowBoard } from "../../src/release-testing/types.js";
import { DEFAULT_TASK_QUERY, parseTaskQuery, queryTaskPage, resolveTaskScope, taskOverview, taskSignal, type TaskWorkspaceBoard } from "../../src/release-testing/task-catalog.js";
import { taskWorkflow } from "../../src/release-testing/workflow-profiles.js";

export function workspaceFixture(board: WorkflowBoard, url?: string): TaskWorkspaceBoard {
  const query = url ? parseTaskQuery(new URL(url).searchParams) : DEFAULT_TASK_QUERY;
  const { items, ...taskPage } = queryTaskPage(board.candidates, resolveTaskScope(query, board.projects, board.targets, [], true), board.projects);
  return { ...board, candidates: items, evidence: [], attachments: [], taskQuery: { ...query, page: taskPage.page }, taskPage, taskOverview: taskOverview(board.candidates.map(task => taskSignal(task, taskWorkflow(task, board.projects))), board.projects) };
}

export async function catalogFixture(size = 1000) {
  const f = await releaseFlowHttp(), template = await f.create();
  await f.repository.deleteCandidate(template.id);
  for (let index = 0; index < size; index++) {
    const task = structuredClone(template);
    task.id = `task-${String(index).padStart(4, "0")}`; task.title = `回归任务 ${index}`; task.sortOrder = index * 1024;
    task.requirement = { source: "text", summary: "完整需求正文".repeat(1000) };
    task.createdAt = task.updatedAt = new Date(Date.UTC(2026, 0, 1, 0, index)).toISOString();
    task.priority = index % 2 ? "P1" : "P0";
    if (index % 10 === 0) for (const progress of Object.values(task.targetProgress!)) { progress.currentProgress = "release-flow"; progress.releaseState = "launched"; }
    if (index % 20 === 0) task.archivedAt = task.updatedAt;
    if (index % 10 === 1) { const progress = task.targetProgress![task.linkedTargets[0]!]!; progress.currentProgress = "test-running"; progress.progressStatus = "blocked"; progress.blockers = ["连接异常"]; }
    await f.repository.saveCandidate(task);
  }
  return f;
}
