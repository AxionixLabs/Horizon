import { useEffect, useId, useRef, useState } from "react";
import type { DeliveryProject, WorkflowBoard } from "../../../src/release-testing/types.js";
import { ProjectLogo } from "../../shared/BrandIcon.js";
import type { BoardOrder } from "./useBoardOrder.js";
import { ALL_PROJECTS_ID } from "./project-scope.js";
import type { WorkspaceScope } from "../../shared/workspace-scope.js";
import type { HeaderModel } from "../task-header/contracts.js";
import "./project-switcher.css";

interface Props { board: WorkflowBoard; model: HeaderModel; project?: DeliveryProject; title: string; scope: WorkspaceScope; order: BoardOrder; selectScope: (scope: WorkspaceScope) => void }

/** The workspace keeps a compact, named alternative to exploring the constellation. */
export function ProjectSwitcher({ board, model, project, title, scope, order, selectScope }: Props) {
  const id = useId();
  const menu = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState({ top: 0, left: 0, maxHeight: 360 });
  useEffect(() => {
    if (!open) return;
    const close = (event: Event) => {
      if (event.target instanceof Node && menu.current?.contains(event.target)) return;
      menu.current?.hidePopover();
    };
    window.addEventListener("resize", close);
    window.addEventListener("scroll", close, true);
    return () => { window.removeEventListener("resize", close); window.removeEventListener("scroll", close, true); };
  }, [open]);
  const show = () => {
    const bounds = trigger.current!.getBoundingClientRect();
    const height = Math.min(360, window.innerHeight - 32);
    const below = window.innerHeight - bounds.bottom - 16;
    const above = bounds.top - 16;
    const useBelow = below >= Math.min(height, 220) || below >= above;
    const maxHeight = Math.max(100, Math.min(height, useBelow ? below : above));
    setPosition({ left: Math.max(16, Math.min(bounds.left, window.innerWidth - 336)), top: useBelow ? bounds.bottom + 8 : Math.max(16, bounds.top - maxHeight - 8), maxHeight });
  };
  return <>
    <h2 id="project-workspace-title">{board.projects.length ? <button ref={trigger} type="button" className="project-switcher-trigger" popoverTarget={id} aria-expanded={open} aria-controls={id} aria-haspopup="dialog" aria-label={`切换项目，当前 ${title}`} title="切换项目或查看全部任务" onClick={show}>
      {project ? <ProjectLogo project={project} /> : <span className="project-switcher-all-mark" aria-hidden="true">◎</span>}<span>{title}</span><svg viewBox="0 0 18 18" aria-hidden="true"><path d="m5 7 4 4 4-4" /></svg>
    </button> : "尚未配置项目"}</h2>
    <div ref={menu} id={id} popover="auto" role="dialog" className="project-switcher-menu" aria-label="切换项目" style={position} onToggle={event => setOpen(event.currentTarget.matches(":popover-open"))}>
      <div className="project-switcher-heading"><strong>切换项目</strong><span>{board.projects.length} 个项目</span></div>
      <p className="project-switcher-help" id={`${id}-help`}>拖动调整顺序，或按 Alt + ↑ / ↓</p>
      <div className="project-switcher-businesses" role="group" aria-label="按业务查看任务">
        {model.businesses.map(business => <button type="button" key={business.id} data-business-id={business.id} aria-pressed={scope.kind === "business" && scope.business === business.id} onClick={() => { selectScope({ kind: "business", business: business.id }); menu.current?.hidePopover(); trigger.current?.focus(); }}>{business.label}<small>{business.taskCount}</small></button>)}
      </div>
      <div className="project-switcher-list" aria-busy={order.saving}>
        <button type="button" className={`project-switcher-item project-switcher-all-item${scope.kind === "all" ? " is-selected" : ""}`} data-project-id={ALL_PROJECTS_ID} aria-pressed={scope.kind === "all"} aria-describedby={`${id}-help`} onClick={() => { selectScope({ kind: "all" }); menu.current?.hidePopover(); trigger.current?.focus(); }}>
          <span className="project-switcher-all-mark" aria-hidden="true">◎</span><span>全部任务</span><small>{board.candidates.length} 项</small><span aria-hidden="true" />
        </button>
        {board.projects.map(value => <button key={value.id} type="button" className={`project-switcher-item${order.className(value.id)}`} data-project-id={value.id} data-project-drag={value.name} aria-pressed={scope.kind === "project" && value.id === scope.projectId} aria-describedby={`${id}-help`} {...order.bind({ kind: "projects" }, value.id)} onKeyDown={event => order.keyboard({ kind: "projects" }, value.id, event)} onClick={() => { selectScope({ kind: "project", projectId: value.id }); menu.current?.hidePopover(); trigger.current?.focus(); }}>
          <ProjectLogo project={value} /><span>{value.name}</span><small>{model.projects.find(project => project.id === value.id)?.taskCount ?? 0} 项</small><svg viewBox="0 0 18 18" aria-hidden="true"><path d="M6 4h.01M12 4h.01M6 9h.01M12 9h.01M6 14h.01M12 14h.01" /></svg>
        </button>)}
      </div>
      <span className="project-switcher-status" role="status">{order.saving ? "正在保存项目顺序…" : "也可以通过上方星图切换项目"}</span>
    </div>
  </>;
}
