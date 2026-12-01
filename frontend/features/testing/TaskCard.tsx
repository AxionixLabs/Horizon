import { taskWorkflow } from "../../../src/release-testing/workflow-profiles.js";
import type { CSSProperties } from "react";
import type { ReleaseCandidate, WorkflowBoard } from "../../../src/release-testing/types.js";
import { platformLabel } from "../../../src/release-testing/catalog.js";
import { PlatformIcon } from "../../shared/BrandIcon.js";
import { Icon } from "../../shared/Icon.js";
import { progressClass, taskProgressLabel, targetsForTask } from "./board-model.js";
import { isTestingStage, platformTestingPercent, taskTestingPercent } from "./task-testing-progress.js";
import { TASK_PERSON_LABELS } from "./task-labels.js";
import type { BoardOrder } from "./useBoardOrder.js";
import { TaskSortControl } from "./TaskSortControl.js";
import { TaskReportIndicator } from "../reports/SignoffInbox.js";
import { useReportInbox } from "../reports/ReportInboxProvider.js";
import "./task-card.css";

interface Props {
  board: WorkflowBoard;
  task: ReleaseCandidate;
  selected: boolean;
  order: BoardOrder;
  focusPlatform?: string;
  openTask: (id: string, targetId?: string) => void;
  onSettings?: (id: string) => void;
  onDelete?: (id: string) => void;
  onArchive?: (id: string) => void;
  deletingId?: string;
}

export function TaskCard({ board, task, selected, order, focusPlatform, openTask, onSettings, onDelete, onArchive, deletingId }: Props) {
  const profile = taskWorkflow(task, board.projects);
  const reportsEnabled = profile.reports;
  const overallPercent = taskTestingPercent(task, profile);
  const hasReport = useReportInbox().byTask.has(task.id) && reportsEnabled;
  const allTargets = targetsForTask(board, task);
  const targets = focusPlatform ? allTargets.filter(target => target.platform === focusPlatform) : allTargets;
  const scope = { kind: "tasks" as const };
  const { onDragOver, onDrop, onClickCapture } = order.bind(scope, task.id);
  return <article className={`task-card${selected ? " selected" : ""}${order.className(task.id)}`} data-task-id={task.id} data-project-id={task.projectId} onDragOver={onDragOver} onDrop={onDrop} onClickCapture={onClickCapture}>
    <div className="task-card-head"><div className="task-card-kind">
      <TaskSortControl task={task} board={board} order={order} />
      <span className="thread-kind" title={task.taskType}>{task.taskType}</span>
    </div>{(onSettings || onDelete || onArchive || hasReport) && <div className="task-card-actions">
      {onArchive && <button type="button" className="task-archive-action" disabled={Boolean(deletingId)} onClick={() => onArchive(task.id)} aria-label={`${task.archivedAt ? "恢复" : "归档"}任务：${task.title}`}>{task.archivedAt ? "恢复" : "归档"}</button>}
      {reportsEnabled && <TaskReportIndicator taskId={task.id} board={board} />}
      {onSettings && <button type="button" data-task-settings={task.id} aria-label={`通用设置：${task.title}`} title="通用设置" disabled={Boolean(deletingId)} onClick={() => onSettings(task.id)}><Icon name="settings" /></button>}
      {onDelete && <button type="button" className="task-card-delete" data-task-delete={task.id} aria-label={`删除任务：${task.title}`} title="删除任务" disabled={Boolean(deletingId)} aria-busy={deletingId === task.id} onClick={() => onDelete(task.id)}><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="M4 6h16M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7" /></svg></button>}
    </div>}</div>
    <button type="button" className="task-card-open" data-task-open={task.id} onClick={() => openTask(task.id)}><h3>{task.title}</h3></button>
    <div className="task-card-meta">
      <span className={`task-card-version${task.priority === "P0" ? " priority-P0" : ""}`} aria-label={`优先级 ${task.priority}`}>{task.priority}</span>
      <span className="task-card-owner"><span className="task-card-separator" aria-hidden="true">·</span><strong aria-label={`${TASK_PERSON_LABELS.owner}：${task.owner || "待分配"}`} title={task.owner || "待分配"}>{task.owner || "待分配"}</strong></span>
      <span className="task-card-evidence"><span className="task-card-separator" aria-hidden="true">·</span><small>证据</small><strong>{task.evidenceCount} 份</strong></span>
    </div>
    <div className={`task-platforms${targets.length ? "" : " empty"}`}><div className="task-platforms-head"><span>适配平台</span><small>{targets.length ? "查看适配详情" : onSettings ? "在设置中配置" : ""}</small></div>
      <div className="task-platform-chips">{targets.length ? targets.map(target => {
        const progress = task.targetProgress?.[target.id] ?? task;
        const percent = platformTestingPercent(task.targetProgress?.[target.id], profile);
        const showProgress = isTestingStage(progress.currentProgress) && profile.stages.some(stage => stage.id === progress.currentProgress);
        return <button type="button" key={target.id} className={`task-platform-chip ${progressClass(board, progress.currentProgress, progress.progressStatus)}`} data-platform-focus={target.id} aria-label={`查看 ${platformLabel(target.platform)}`} title={`打开任务 · ${platformLabel(target.platform)}`} onClick={() => openTask(task.id, target.id)}>
          <span className="platform-chip-mark" aria-hidden="true"><PlatformIcon platform={target.platform} /></span><span className="platform-chip-copy"><strong>{platformLabel(target.platform)}</strong><small>{taskProgressLabel(board, progress, profile)}</small><span aria-hidden="true">›</span></span>{showProgress && <span className="platform-chip-bar"><i style={{ "--platform-progress": `${percent}%` } as CSSProperties} /></span>}
        </button>;
      }) : <span className="task-platform-empty">未选择适配平台</span>}</div>
    </div>
    <div className="task-card-progress" role="progressbar" aria-label="整体测试进度" aria-valuemin={0} aria-valuemax={100} aria-valuenow={overallPercent}>
      <span className="task-card-progress-track" aria-hidden="true"><span className="task-card-progress-fill" style={{ "--task-progress": `${overallPercent}%` } as CSSProperties} /></span>
      <span className="task-card-progress-value" aria-hidden="true">{overallPercent}%</span>
    </div>
  </article>;
}
