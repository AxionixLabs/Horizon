import type { WorkflowBoard } from "../../../src/release-testing/types.js";
import { platformLabel } from "../../../src/release-testing/catalog.js";
import { PlatformIcon } from "../../shared/BrandIcon.js";
import type { BoardStore } from "./board-store.js";
import { TaskCard } from "./TaskCard.js";
import { TaskHero } from "./TaskHero.js";
import { ProjectSwitcher } from "./ProjectSwitcher.js";
import { useBoardOrder } from "./useBoardOrder.js";
import { useTaskWorkspace } from "./useTaskWorkspace.js";
import "./task-board.css";

interface Props {
  board: WorkflowBoard;
  active: boolean;
  store: BoardStore;
  selectedId: string;
  openTask: (id: string, targetId?: string) => void;
  notify: (message: string, error?: boolean) => void;
  onSettings?: (id: string) => void;
  onDelete?: (id: string) => void;
  deletingId?: string;
}

export function TaskBoard({ board, active, store, selectedId, openTask, notify, onSettings, onDelete, deletingId }: Props) {
  const workspace = useTaskWorkspace(board);
  const { scope, project, title, items, platforms: projectPlatforms, platform: activePlatformFilter, visibleItems, stats, selectScope, selectPlatform } = workspace;
  const hasProjects = board.projects.length > 0;
  const order = useBoardOrder(store, notify);
  const inspect = (id: string, targetId?: string) => {
    const task = board.candidates.find(task => task.id === id);
    if (!task) return;
    openTask(id, targetId);
  };
  return <>
    <TaskHero board={board} active={active} model={workspace.headerModel} scope={scope} selectScope={selectScope} openTask={inspect} />
    <section className="board-grid" id="execution" aria-busy={order.saving}>
      <p className="board-sr-only" id="board-sort-help">拖动调整顺序，或聚焦后按 Alt 加上、下方向键移动。</p>
      <div className="threads">
        <div className="project-board">
          <section className="project-workspace"><div className="workspace-head"><div className="workspace-controls"><ProjectSwitcher board={board} model={workspace.headerModel} project={project} title={title} scope={scope} order={order} selectScope={selectScope} /><div className="platform-filter" role="group" aria-label="按适配平台筛选任务"><button type="button" className={`platform-filter-button${!activePlatformFilter ? " active" : ""}`} data-platform-filter="all" aria-pressed={!activePlatformFilter} onClick={() => selectPlatform("")}>全部 <small>{items.length}</small></button>{projectPlatforms.map(target => <button type="button" className={`platform-filter-button${activePlatformFilter === target.platform ? " active" : ""}`} key={target.platform} data-platform-filter={target.platform} aria-pressed={activePlatformFilter === target.platform} onClick={() => selectPlatform(target.platform)}><PlatformIcon platform={target.platform} /><span>{platformLabel(target.platform)}</span><small>{workspace.platformCounts.get(target.platform) ?? 0}</small></button>)}</div></div><div className="workspace-summary" id="workspace-summary" hidden={!visibleItems.length} aria-label={scope.kind === "all" ? "全部项目统计" : `${title}统计`}>{[[visibleItems.length, "任务总数"], [stats.active, "测试中"], [stats.pending, "待处理"], [`${stats.progress}%`, "整体完成度"]].map(([value, label]) => <div className="workspace-stat" key={label}><strong>{value}</strong><span>{label}</span></div>)}</div></div>
            <div className="thread-grid" id="thread-grid">{visibleItems.length ? <div className="task-card-grid">{visibleItems.map(task => <TaskCard key={task.id} board={board} task={task} selected={task.id === selectedId} order={order} focusPlatform={activePlatformFilter} openTask={inspect} onSettings={onSettings} onDelete={onDelete} deletingId={deletingId} />)}</div> : <div className="empty"><strong>{!hasProjects ? "还没有项目集" : activePlatformFilter ? `没有关联 ${platformLabel(activePlatformFilter)} 的任务` : "还没有任务"}</strong>{!hasProjects ? "先创建项目集，再建立测试任务。" : activePlatformFilter ? "切换到全部或其他平台查看任务。" : scope.kind !== "all" ? "创建任务后，这里会展示当前范围的任务卡片。" : "创建任务后，这里会展示全部项目的任务。"}</div>}</div>
          </section>
        </div>
      </div>
    </section>
  </>;
}
