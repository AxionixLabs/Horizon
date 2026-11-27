import { useEffect, useState } from "react";
import type { WorkflowBoard } from "../../../src/release-testing/types.js";
import { TaskAttention } from "./TaskAttention.js";
import { ProjectConstellation } from "./ProjectConstellation.js";
import "./task-hero.css";

export function TaskHero({ board, active, projectId, selectProject, openTask }: {
  board: WorkflowBoard;
  active: boolean;
  projectId: string;
  selectProject: (id: string) => void;
  openTask: (id: string) => void;
}) {
  const [collapsed, setCollapsed] = useState(true);
  const [controlsHost, setControlsHost] = useState<HTMLDivElement | null>(null);
  // Re-entering starts folded; data refreshes keep the current view and chart state.
  useEffect(() => { if (!active) setCollapsed(true); }, [active]);

  return <section className="task-hero" id="evidence" data-collapsed={collapsed} aria-label="任务门头">
    <div className="task-hero-toolbar">
      <div className="task-hero-orbit-controls" ref={setControlsHost} inert={collapsed} aria-hidden={collapsed} />
      <button type="button" className="task-hero-toggle" aria-controls="task-hero-content" aria-expanded={!collapsed} aria-label={collapsed ? "展开门头" : "收起门头"} title={collapsed ? "展开门头" : "收起门头"} onClick={() => setCollapsed(current => !current)}>
        <svg viewBox="0 0 18 18" aria-hidden="true"><path d="m5 7 4 4 4-4" /></svg>
      </button>
    </div>
    <div className="task-hero-panel" id="task-hero-content" inert={collapsed} aria-hidden={collapsed}>
      <div className="task-hero-clip">
        <article className="hero"><TaskAttention board={board} openTask={openTask} />
          <ProjectConstellation board={board} selectedId={projectId} selectProject={selectProject} active={active && !collapsed} controlsHost={controlsHost} />
        </article>
      </div>
    </div>
  </section>;
}
