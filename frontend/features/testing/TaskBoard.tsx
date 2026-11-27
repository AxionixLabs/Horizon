import { useEffect, useState } from "react";
import type { WorkflowBoard } from "../../../src/release-testing/types.js";
import { platformLabel } from "../../../src/release-testing/catalog.js";
import { PlatformIcon } from "../../shared/BrandIcon.js";
import type { BoardStore } from "./board-store.js";
import { projectStats, targetsForTask } from "./board-model.js";
import { TaskCard } from "./TaskCard.js";
import { TaskAttention } from "./TaskAttention.js";
import { ProjectConstellation } from "./ProjectConstellation.js";
import { ProjectSwitcher } from "./ProjectSwitcher.js";
import { useBoardOrder } from "./useBoardOrder.js";
import { ALL_PROJECTS_ID } from "./project-scope.js";
import "./task-board.css";

interface Props {
  board: WorkflowBoard;
  store: BoardStore;
  selectedId: string;
  openTask: (id: string, targetId?: string) => void;
  notify: (message: string, error?: boolean) => void;
  onSettings?: (id: string) => void;
  onDelete?: (id: string) => void;
  deletingId?: string;
}

export function TaskBoard({ board, store, selectedId, openTask, notify, onSettings, onDelete, deletingId }: Props) {
  const [projectId, setProjectId] = useState(ALL_PROJECTS_ID);
  const [platformFilter, setPlatformFilter] = useState("");
  useEffect(() => {
    if (projectId !== ALL_PROJECTS_ID && !board.projects.some(project => project.id === projectId)) setProjectId(ALL_PROJECTS_ID);
  }, [board.projects, projectId]);
  const project = projectId === ALL_PROJECTS_ID ? undefined : board.projects.find(item => item.id === projectId);
  const hasProjects = board.projects.length > 0;
  const items = project ? board.candidates.filter(task => task.projectId === project.id) : board.candidates;
  const projectPlatforms = [...new Map((project ? board.targets.filter(target => project.targets.includes(target.id)) : board.targets.filter(target => target.enabled)).map(target => [target.platform, target])).values()];
  useEffect(() => {
    if (platformFilter && !projectPlatforms.some(target => target.platform === platformFilter)) setPlatformFilter("");
  }, [platformFilter, projectPlatforms]);
  const activePlatformFilter = platformFilter && projectPlatforms.some(target => target.platform === platformFilter) ? platformFilter : "";
  const visibleItems = activePlatformFilter ? items.filter(task => targetsForTask(board, task).some(target => target.platform === activePlatformFilter)) : items;
  const stats = projectStats(board, visibleItems);
  const order = useBoardOrder(store, notify);
  const inspect = (id: string, targetId?: string) => {
    const task = board.candidates.find(task => task.id === id);
    if (!task) return;
    openTask(id, targetId);
  };
  const selectProject = (id: string) => { setProjectId(id); setPlatformFilter(""); };
  const platformTaskCount = (platform: string) => items.filter(task => targetsForTask(board, task).some(target => target.platform === platform)).length;
  return <>
    <section className="hero-grid" id="evidence">
      <article className="hero"><TaskAttention board={board} openTask={inspect} />
        <ProjectConstellation board={board} selectedId={projectId} selectProject={selectProject} />
      </article>

    </section>
    <section className="board-grid" id="execution" aria-busy={order.saving}>
      <p className="board-sr-only" id="board-sort-help">拖动调整顺序，或聚焦后按 Alt 加上、下方向键移动。</p>
      <div className="threads">
        <div className="project-board">
          <section className="project-workspace"><div className="workspace-head"><div className="workspace-controls"><ProjectSwitcher board={board} project={project} selectedId={projectId} order={order} selectProject={selectProject} /><div className="platform-filter" role="group" aria-label="按适配平台筛选任务"><button type="button" className={`platform-filter-button${!activePlatformFilter ? " active" : ""}`} data-platform-filter="all" aria-pressed={!activePlatformFilter} onClick={() => setPlatformFilter("")}>全部 <small>{items.length}</small></button>{projectPlatforms.map(target => <button type="button" className={`platform-filter-button${activePlatformFilter === target.platform ? " active" : ""}`} key={target.platform} data-platform-filter={target.platform} aria-pressed={activePlatformFilter === target.platform} onClick={() => setPlatformFilter(target.platform)}><PlatformIcon platform={target.platform} /><span>{platformLabel(target.platform)}</span><small>{platformTaskCount(target.platform)}</small></button>)}</div></div><div className="workspace-summary" id="workspace-summary" hidden={!visibleItems.length} aria-label={project ? "项目集统计" : "全部项目统计"}>{[[visibleItems.length, "任务总数"], [stats.active, "测试中"], [stats.pending, "待处理"], [`${stats.progress}%`, "整体完成度"]].map(([value, label]) => <div className="workspace-stat" key={label}><strong>{value}</strong><span>{label}</span></div>)}</div></div>
            <div className="thread-grid" id="thread-grid">{visibleItems.length ? <div className="task-card-grid">{visibleItems.map(task => <TaskCard key={task.id} board={board} task={task} selected={task.id === selectedId} order={order} focusPlatform={activePlatformFilter} openTask={inspect} onSettings={onSettings} onDelete={onDelete} deletingId={deletingId} />)}</div> : <div className="empty"><strong>{!hasProjects ? "还没有项目集" : activePlatformFilter ? `没有关联 ${platformLabel(activePlatformFilter)} 的任务` : "还没有任务"}</strong>{!hasProjects ? "先创建项目集，再建立测试任务。" : activePlatformFilter ? "切换到全部或其他平台查看任务。" : project ? "创建任务后，这里会展示任务卡片。" : "创建任务后，这里会展示全部项目的任务。"}</div>}</div>
          </section>
        </div>
      </div>
    </section>
  </>;
}
