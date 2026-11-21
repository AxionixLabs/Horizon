import { useId, useRef, useState } from "react";
import type { ReleaseCandidate, WorkflowBoard } from "../../../src/release-testing/types.js";
import type { BoardOrder } from "./useBoardOrder.js";

/** Touch and mouse alternative to dragging; Alt+arrows keep keyboard focus in place. */
export function TaskSortControl({ task, board, order }: { task: ReleaseCandidate; board: WorkflowBoard; order: BoardOrder }) {
  const id = useId();
  const menu = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState({ top: 0, left: 0 });
  const tasks = board.candidates.filter(item => item.projectId === task.projectId);
  const index = tasks.findIndex(item => item.id === task.id);
  const scope = { kind: "tasks" as const, projectId: task.projectId };
  const move = (offset: number) => {
    menu.current?.hidePopover();
    const target = tasks[index + offset];
    if (target) void order.move(scope, task.id, target.id);
  };
  return <>
    <button type="button" className="drag-grip task-sort-handle" aria-label={`排序 ${task.title}`} aria-describedby="board-sort-help" aria-disabled={order.saving} aria-controls={id} popoverTarget={id} onKeyDown={event => order.keyboard(scope, task.id, event)} onClick={event => {
      const rect = event.currentTarget.getBoundingClientRect();
      setPosition({ top: Math.min(rect.bottom + 6, innerHeight - 108), left: Math.min(rect.left, innerWidth - 144) });
    }} />
    <div ref={menu} id={id} popover="auto" className="task-sort-menu" style={position} aria-label={`调整 ${task.title} 的顺序`}>
      <button type="button" disabled={order.saving || index <= 0} onClick={() => move(-1)}>上移<span aria-hidden="true">↑</span></button>
      <button type="button" disabled={order.saving || index === tasks.length - 1} onClick={() => move(1)}>下移<span aria-hidden="true">↓</span></button>
    </div>
  </>;
}
