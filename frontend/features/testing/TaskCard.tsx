import type { CSSProperties } from "react";
import type { ReleaseCandidate, WorkflowBoard } from "../../../src/release-testing/types.js";
import { platformLabel } from "../../../src/release-testing/catalog.js";
import { PlatformIcon } from "../../shared/BrandIcon.js";
import { progressClass, progressClasses, progressLabel, projectStats, targetsForTask } from "./board-model.js";
import type { BoardOrder } from "./useBoardOrder.js";
import { TaskSortControl } from "./TaskSortControl.js";

interface Props {
  board: WorkflowBoard;
  task: ReleaseCandidate;
  selected: boolean;
  order: BoardOrder;
  openTask: (id: string, targetId?: string) => void;
}

export function TaskCard({ board, task, selected, order, openTask }: Props) {
  const status = progressClass(board, task.currentProgress, task.progressStatus);
  const targets = targetsForTask(board, task);
  const scope = { kind: "tasks" as const, projectId: task.projectId };
  return <article className={`task-card ${status}${selected ? " selected" : ""}${order.className(task.id)}`} data-task-id={task.id} data-project-id={task.projectId} {...order.bind(scope, task.id)}>
    <div className="task-card-head"><div className="task-card-kind">
      <TaskSortControl task={task} board={board} order={order} />
      <span className="thread-kind">{task.taskType}</span>
    </div><span className={`thread-status ${status}`}>{progressLabel(board, task.currentProgress)}</span></div>
    <button type="button" className="task-card-open" data-task-open={task.id} onClick={() => openTask(task.id)}><h3>{task.title}</h3><span className={`task-card-version${task.priority === "P0" ? " priority-P0" : ""}`} aria-label={`优先级 ${task.priority}`}>{task.priority}</span></button>
    <div className="task-card-facts"><span><small>任务进度</small><strong>{progressLabel(board, task.currentProgress)}</strong></span><span><small>任务主责</small><strong>{task.owner || "未分配"}</strong></span><span><small>证据</small><strong>{task.evidenceCount} 份</strong></span></div>
    <div className={`task-platforms${targets.length ? "" : " empty"}`}><div className="task-platforms-head"><span>适配平台</span><small>{targets.length ? "查看适配详情" : "详情中可设置"}</small></div>
      <div className="task-platform-chips">{targets.length ? targets.map(target => {
        const progress = task.targetProgress?.[target.id] ?? task;
        const percent = projectStats(board, [{ ...task, checkpoints: progress.checkpoints }]).progress;
        return <button type="button" key={target.id} className={`task-platform-chip ${progressClass(board, progress.currentProgress, progress.progressStatus)}`} data-platform-focus={target.id} aria-label={`查看 ${platformLabel(target.platform)}`} title={`查看 ${target.name} · ${platformLabel(target.platform)}`} onClick={() => openTask(task.id, target.id)}>
          <span className="platform-chip-mark" aria-hidden="true"><PlatformIcon platform={target.platform} /></span><span className="platform-chip-copy"><strong>{platformLabel(target.platform)}</strong><small>{progressLabel(board, progress.currentProgress)}</small></span><span className="platform-chip-bar"><i style={{ "--platform-progress": `${percent}%` } as CSSProperties} /></span>
        </button>;
      }) : <span className="task-platform-empty">未选择适配端</span>}</div>
    </div>
    <div className="task-card-foot"><div className="task-card-progress" aria-label="整体流程进度">{progressClasses(board, task).map((value, index) => <i key={board.stages[index]!.id} className={value} />)}</div><span>{progressLabel(board, task.currentProgress)}</span></div>
  </article>;
}
