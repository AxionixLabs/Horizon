import type { CSSProperties } from "react";
import { taskWorkflow, type WorkflowProfile } from "../../../src/release-testing/workflow-profiles.js";
import type { ReleaseCandidate, WorkflowBoard } from "../../../src/release-testing/types.js";
import { platformLabel } from "../../../src/release-testing/catalog.js";
import { PlatformIcon } from "../../shared/BrandIcon.js";
import { Icon } from "../../shared/Icon.js";
import { TaskSortControl } from "./TaskSortControl.js";
import { TaskReportIndicator } from "../reports/SignoffInbox.js";
import { taskProgressLabel, targetsForTask } from "./board-model.js";
import { isTestingStage, taskTestingPercent } from "./task-testing-progress.js";
import type { BoardOrder } from "./useBoardOrder.js";
import "./task-list.css";

interface TaskListProps {
  board: WorkflowBoard;
  order: BoardOrder;
  openTask: (id: string, targetId?: string) => void;
  actions: (task: ReleaseCandidate) => {
    onSettings?: (id: string) => void;
    onDelete?: (id: string) => void;
    onArchive?: (id: string) => void;
    deletingId?: string;
  };
}

function PlatformEntries({ board, task, profile, openTask }: Pick<TaskListProps, "board" | "openTask"> & { task: ReleaseCandidate; profile: WorkflowProfile }) {
  const targets = targetsForTask(board, task);
  return <div className="task-list-platforms" role="cell">
    {targets.length ? targets.map(target => {
      const progress = task.targetProgress?.[target.id] ?? task;
      const stage = taskProgressLabel(board, progress, profile);
      const testing = isTestingStage(progress.currentProgress);
      const status = testing ? { "in-progress": "", completed: "已完成", blocked: "待修复", paused: "已暂停" }[progress.progressStatus] : "";
      const description = status ? `${stage} · ${status}` : stage;
      return <button type="button" key={target.id} className="task-list-platform" data-state={testing ? progress.progressStatus : undefined}
        data-platform-focus={target.id} title={`${platformLabel(target.platform)} · ${description}`} aria-label={`查看 ${platformLabel(target.platform)}：${description}`} onClick={() => openTask(task.id, target.id)}>
        <PlatformIcon platform={target.platform} />
        <span className="task-list-platform-copy"><span>{platformLabel(target.platform)}</span><small><span>{stage}</span>{status && <span className="task-list-platform-status">{status}</span>}</small></span>
      </button>;
    }) : <span className="task-list-no-platforms">未选择适配平台</span>}
  </div>;
}

function TaskListRow({ task, board, order, openTask, actions }: TaskListProps & { task: ReleaseCandidate }) {
  const { onSettings, onDelete, onArchive, deletingId } = actions(task);
  const { onDragOver, onDrop, onClickCapture } = order.bind({ kind: "tasks" }, task.id);
  const project = board.projects.find(project => project.id === task.projectId);
  const profile = taskWorkflow(task, board.projects);
  const percent = taskTestingPercent(task, profile);
  return <div className={`task-list-row${order.className(task.id)}`} role="row" data-task-id={task.id} onDragOver={onDragOver} onDrop={onDrop} onClickCapture={onClickCapture}>
    <div className="task-list-title" role="cell">
      <TaskSortControl task={task} board={board} order={order} />
      <div className="task-list-identity">
        <button type="button" className="task-list-open" data-task-open={task.id} title={task.title} onClick={() => openTask(task.id)}>{task.title}</button>
        <div className="task-list-meta">
          <span className="task-list-priority" data-priority={task.priority} aria-label={`优先级 ${task.priority}`}>{task.priority}</span>
          {project && <span title={project.name}>{project.name}</span>}
          <span className="task-list-type">{task.taskType}</span>
        </div>
      </div>
    </div>
    <PlatformEntries board={board} task={task} profile={profile} openTask={openTask} />
    <div className="task-list-person" role="cell">
      <span className="task-list-owner" aria-label={`任务主责：${task.owner || "待分配"}`} title={task.owner || "待分配"}>{task.owner || "待分配"}</span>
      <time dateTime={task.updatedAt} title={`更新于 ${new Date(task.updatedAt).toLocaleString("zh-CN")}`}>{new Date(task.updatedAt).toLocaleDateString("zh-CN", { year: "numeric", month: "2-digit", day: "2-digit" })}</time>
    </div>
    <div className="task-list-end" role="cell">
      <div className="task-list-progress" role="progressbar" aria-label="整体测试进度" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}>
        <span className="task-list-progress-track" aria-hidden="true"><span style={{ "--task-progress": percent / 100 } as CSSProperties} /></span>
        <span className="task-list-progress-value" aria-hidden="true">{percent}%</span>
      </div>
      <div className="task-list-actions">
      {profile.reports && <TaskReportIndicator taskId={task.id} board={board} />}
      {onArchive && <button type="button" className="task-list-archive" disabled={Boolean(deletingId)} onClick={() => onArchive(task.id)}>{task.archivedAt ? "恢复" : "归档"}</button>}
      {onSettings && <button type="button" aria-label={`通用设置：${task.title}`} title="通用设置" disabled={Boolean(deletingId)} onClick={() => onSettings(task.id)}><Icon name="settings" /></button>}
      {onDelete && <button type="button" className="task-list-delete" aria-label={`删除任务：${task.title}`} title="删除任务" disabled={Boolean(deletingId)} aria-busy={deletingId === task.id} onClick={() => onDelete(task.id)}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6h16M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7" /></svg></button>}
      </div>
    </div>
  </div>;
}

export function TaskList(props: TaskListProps) {
  return <div className="task-list" role="table" aria-label="任务列表">
    <div className="task-list-head" role="row">
      <span role="columnheader">任务</span><span role="columnheader">平台进度</span><span role="columnheader">主责 / 更新</span><span role="columnheader">测试进度</span>
    </div>
    {props.board.candidates.map(task => <TaskListRow key={task.id} task={task} {...props} />)}
  </div>;
}
