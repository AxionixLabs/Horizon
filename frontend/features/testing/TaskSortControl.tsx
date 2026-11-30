import { useId, useRef, useState } from "react";
import type { ReleaseCandidate, WorkflowBoard } from "../../../src/release-testing/types.js";
import { ProjectLogo } from "../../shared/BrandIcon.js";
import type { BoardOrder } from "./useBoardOrder.js";

/** Touch and mouse alternative to dragging; Alt+arrows keep keyboard focus in place. */
export function TaskSortControl({ task, board, order }: { task: ReleaseCandidate; board: WorkflowBoard; order: BoardOrder }) {
  const id = useId();
  const menu = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState({ top: 0, left: 0 });
  const tasks = board.candidates.filter(item => item.projectId === task.projectId);
  const index = tasks.findIndex(item => item.id === task.id);
  const scope = { kind: "tasks" as const, projectId: task.projectId };
  const project = board.projects.find(value => value.id === task.projectId);
  const { draggable, onDragStart, onDragEnd } = order.bind(scope, task.id);
  const move = (offset: number) => {
    menu.current?.hidePopover();
    const target = tasks[index + offset];
    if (target) void order.move(scope, task.id, target.id);
  };
  if (!order.allowed(scope)) return <span className="task-sort-handle task-sort-static" title={project?.name}><ProjectLogo project={project ?? { logoDataUrl: "" }} /></span>;
  return <>
    <button type="button" className="task-sort-handle" aria-label={`排序 ${task.title}`} title={`${project?.name ?? "项目"} · 拖动排序，点击调整顺序`} aria-describedby="board-sort-help" aria-disabled={order.saving} aria-controls={id} popoverTarget={id} draggable={draggable} onDragStart={event => {
      onDragStart(event);
      if (event.defaultPrevented) return;
      menu.current?.hidePopover();
      const card = event.currentTarget.closest<HTMLElement>(".task-card");
      if (card) {
        const bounds = card.getBoundingClientRect();
        event.dataTransfer.setDragImage(card, event.clientX - bounds.left, event.clientY - bounds.top);
      }
    }} onDragEnd={onDragEnd} onKeyDown={event => order.keyboard(scope, task.id, event)} onClick={event => {
      const rect = event.currentTarget.getBoundingClientRect();
      setPosition({ top: Math.min(rect.bottom + 6, innerHeight - 190), left: Math.min(rect.left, innerWidth - 192) });
    }}><ProjectLogo project={project ?? { logoDataUrl: "" }} /></button>
    <div ref={menu} id={id} popover="auto" className="task-sort-menu" style={position} aria-label={`调整 ${task.title} 的顺序`}>
      <button type="button" disabled={order.saving || index <= 0} onClick={() => move(-1)}>上移<span aria-hidden="true">↑</span></button>
      <button type="button" disabled={order.saving || index === tasks.length - 1} onClick={() => move(1)}>下移<span aria-hidden="true">↓</span></button>
      <button type="button" disabled={order.saving} onClick={() => { menu.current?.hidePopover(); void order.move(scope, task.id, "", "first"); }}>移到项目首位</button>
      <button type="button" disabled={order.saving} onClick={() => { menu.current?.hidePopover(); void order.move(scope, task.id, "", "last"); }}>移到项目末位</button>
    </div>
  </>;
}
