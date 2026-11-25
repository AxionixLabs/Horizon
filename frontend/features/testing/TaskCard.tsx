import type { CSSProperties } from "react";
import type { ReleaseCandidate, WorkflowBoard } from "../../../src/release-testing/types.js";
import { platformLabel } from "../../../src/release-testing/catalog.js";
import { PlatformIcon } from "../../shared/BrandIcon.js";
import { progressClass, progressClasses, progressLabel, taskProgressLabel, projectStats, targetsForTask } from "./board-model.js";
import { TASK_PERSON_LABELS } from "./task-labels.js";
import type { BoardOrder } from "./useBoardOrder.js";
import { TaskSortControl } from "./TaskSortControl.js";
import "./task-card.css";

interface Props {
  board: WorkflowBoard;
  task: ReleaseCandidate;
  selected: boolean;
  order: BoardOrder;
  focusPlatform?: string;
  openTask: (id: string, targetId?: string) => void;
}

export function TaskCard({ board, task, selected, order, focusPlatform, openTask }: Props) {
  const allTargets = targetsForTask(board, task);
  const targets = focusPlatform ? allTargets.filter(target => target.platform === focusPlatform) : allTargets;
  const focusTarget = focusPlatform ? targets[0] : undefined;
  const focusProgress = focusTarget ? task.targetProgress?.[focusTarget.id] ?? task : task;
  const status = progressClass(board, focusProgress.currentProgress, focusProgress.progressStatus);
  const scope = { kind: "tasks" as const, projectId: task.projectId };
  const { onDragOver, onDrop, onClickCapture } = order.bind(scope, task.id);
  return <article className={`task-card ${status}${selected ? " selected" : ""}${order.className(task.id)}`} data-task-id={task.id} data-project-id={task.projectId} onDragOver={onDragOver} onDrop={onDrop} onClickCapture={onClickCapture}>
    <div className="task-card-head"><div className="task-card-kind">
      <TaskSortControl task={task} board={board} order={order} />
      <span className="thread-kind">{task.taskType}</span>
    </div><span className={`thread-status ${status}`}>{taskProgressLabel(board, focusPlatform ? { currentProgress: focusProgress.currentProgress, releaseState: focusProgress.releaseState } : task)}</span></div>
    <button type="button" className="task-card-open" data-task-open={task.id} onClick={() => openTask(task.id, focusTarget?.id)}><h3>{task.title}</h3></button>
    <div className="task-card-meta">
      <span className={`task-card-version${task.priority === "P0" ? " priority-P0" : ""}`} aria-label={`优先级 ${task.priority}`}>{task.priority}</span>
      <span className="task-card-owner"><span className="task-card-separator" aria-hidden="true">·</span><strong aria-label={`${TASK_PERSON_LABELS.owner}：${task.owner || "未分配"}`} title={task.owner || "未分配"}>{task.owner || "未分配"}</strong></span>
      <span className="task-card-evidence"><span className="task-card-separator" aria-hidden="true">·</span><small>证据</small><strong>{task.evidenceCount} 份</strong></span>
    </div>
    <div className={`task-platforms${targets.length ? "" : " empty"}`}><div className="task-platforms-head"><span>适配平台</span><small>{targets.length ? "查看适配详情" : "详情中可设置"}</small></div>
      <div className="task-platform-chips">{targets.length ? targets.map(target => {
        const progress = task.targetProgress?.[target.id] ?? task;
        const percent = projectStats(board, [{ ...task, checkpoints: progress.checkpoints }]).progress;
        return <button type="button" key={target.id} className={`task-platform-chip ${progressClass(board, progress.currentProgress, progress.progressStatus)}`} data-platform-focus={target.id} aria-label={`查看 ${platformLabel(target.platform)}`} title={`查看 ${target.name} · ${platformLabel(target.platform)}`} onClick={() => openTask(task.id, target.id)}>
          <span className="platform-chip-mark" aria-hidden="true"><PlatformIcon platform={target.platform} /></span><span className="platform-chip-copy"><strong>{platformLabel(target.platform)}</strong><small>{progress.currentProgress === "release-flow" ? task.releaseState === "launched" ? "已上线" : task.releaseState === "pending-release" ? "待发布" : "待签发" : progressLabel(board, progress.currentProgress)}</small></span><span className="platform-chip-bar"><i style={{ "--platform-progress": `${percent}%` } as CSSProperties} /></span>
        </button>;
      }) : <span className="task-platform-empty">未选择适配平台</span>}</div>
    </div>
    <div className="task-card-foot"><div className="task-card-progress" aria-label={focusPlatform ? `${platformLabel(focusPlatform)}流程进度` : "整体流程进度"}>{progressClasses(board, focusProgress).map((value, index) => <i key={board.stages[index]!.id} className={value} />)}</div><span>{taskProgressLabel(board, focusPlatform ? { currentProgress: focusProgress.currentProgress, releaseState: focusProgress.releaseState } : task)}</span></div>
  </article>;
}
