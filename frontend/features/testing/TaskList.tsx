import { taskWorkflow } from "../../../src/release-testing/workflow-profiles.js";
import type { ReleaseCandidate, WorkflowBoard } from "../../../src/release-testing/types.js";
import { platformLabel } from "../../../src/release-testing/catalog.js";
import { PlatformIcon } from "../../shared/BrandIcon.js";
import { Icon } from "../../shared/Icon.js";
import { TaskSortControl } from "./TaskSortControl.js";
import { TaskReportIndicator } from "../reports/SignoffInbox.js";
import { taskProgressLabel, targetsForTask } from "./board-model.js";
import type { BoardOrder } from "./useBoardOrder.js";

export function TaskList({ board, order, openTask, actions }: {
  board: WorkflowBoard; order: BoardOrder; openTask: (id: string, targetId?: string) => void;
  actions: (task: ReleaseCandidate) => { onSettings?: (id: string) => void; onDelete?: (id: string) => void; onArchive?: (id: string) => void; deletingId?: string };
}) {
  return <div className="task-list" role="table" aria-label="任务列表">
    <div className="task-list-head" role="row"><span role="columnheader">任务</span><span role="columnheader">优先级</span><span role="columnheader">主责</span><span role="columnheader">平台进度</span><span role="columnheader">更新</span><span role="columnheader">操作</span></div>
    {board.candidates.map(task => {
      const { onSettings, onDelete, onArchive, deletingId } = actions(task);
      const { onDragOver, onDrop, onClickCapture } = order.bind({ kind: "tasks", projectId: task.projectId }, task.id);
      return <div className={`task-list-row${order.className(task.id)}`} role="row" key={task.id} data-task-id={task.id} onDragOver={onDragOver} onDrop={onDrop} onClickCapture={onClickCapture}>
        <div className="task-list-title" role="cell"><TaskSortControl task={task} board={board} order={order} /><button type="button" data-task-open={task.id} title={task.title} onClick={() => openTask(task.id)}><strong>{task.title}</strong><small>{task.taskType} · {board.projects.find(project => project.id === task.projectId)?.name}</small></button></div>
        <span role="cell" className={`task-list-priority priority-${task.priority}`}>{task.priority}</span>
        <span role="cell" className="task-list-owner" title={task.owner}>{task.owner || "待分配"}</span>
        <div role="cell" className="task-list-platforms">{targetsForTask(board, task).map(target => <button type="button" key={target.id} title={`${platformLabel(target.platform)} · ${taskProgressLabel(board, task.targetProgress?.[target.id] ?? task, taskWorkflow(task, board.projects))}`} onClick={() => openTask(task.id, target.id)}><PlatformIcon platform={target.platform} /><span>{taskProgressLabel(board, task.targetProgress?.[target.id] ?? task, taskWorkflow(task, board.projects))}</span></button>)}</div>
        <time role="cell" dateTime={task.updatedAt} title={new Date(task.updatedAt).toLocaleString("zh-CN")}>{new Date(task.updatedAt).toLocaleDateString("zh-CN", { year: "numeric", month: "2-digit", day: "2-digit" })}</time>
        <div role="cell" className="task-list-actions">{taskWorkflow(task, board.projects).reports && <TaskReportIndicator taskId={task.id} board={board} />}{onArchive && <button type="button" disabled={Boolean(deletingId)} onClick={() => onArchive(task.id)}>{task.archivedAt ? "恢复" : "归档"}</button>}{onSettings && <button type="button" aria-label={`通用设置：${task.title}`} title="通用设置" onClick={() => onSettings(task.id)}><Icon name="settings" /></button>}{onDelete && <button type="button" aria-label={`删除任务：${task.title}`} title="删除任务" disabled={Boolean(deletingId)} onClick={() => onDelete(task.id)}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6h16M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7"/></svg></button>}</div>
      </div>;
    })}
  </div>;
}
