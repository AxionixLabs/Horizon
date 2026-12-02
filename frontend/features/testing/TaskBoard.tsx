import { useEffect, useRef, useState } from "react";
import { TaskAttention, type AttentionRequest } from "./TaskAttention.js";
import type { TaskWorkspaceBoard } from "../../../src/release-testing/task-catalog.js";
import { taskSignal } from "../../../src/release-testing/task-catalog.js";
import type { ReleaseCandidate } from "../../../src/release-testing/types.js";
import { isTaskAdministrator } from "../../../src/release-testing/task-permissions.js";
import { platformLabel } from "../../../src/release-testing/catalog.js";
import { PlatformIcon } from "../../shared/BrandIcon.js";
import { Icon } from "../../shared/Icon.js";
import { useAuth } from "../../app/auth.js";
import { useFeedback } from "../../shared/FeedbackProvider.js";
import { requestJson } from "../../shared/api.js";
import type { BoardStore } from "./board-store.js";
import { TaskCard } from "./TaskCard.js";
import { TaskList } from "./TaskList.js";
import { TaskHero } from "./TaskHero.js";
import { ProjectSwitcher } from "./ProjectSwitcher.js";
import { useBoardOrder } from "./useBoardOrder.js";
import { useTaskWorkspace } from "./useTaskWorkspace.js";
import { TaskCatalogControls, TaskCatalogPager, type TaskLayout } from "./TaskCatalogControls.js";
import "./task-board.css";
import "./task-catalog.css";

interface Props {
  board: TaskWorkspaceBoard; active: boolean; store: BoardStore; selectedId: string;
  openTask: (id: string, targetId?: string) => void; notify: (message: string, error?: boolean) => void;
  onSettings?: (id: string) => void; onDelete?: (id: string) => void; deletingId?: string;
}

export function TaskBoard({ board, active, store, selectedId, openTask, notify, onSettings, onDelete, deletingId }: Props) {
  const [attention, setAttention] = useState<AttentionRequest | null>(null);
  const [archivingId, setArchivingId] = useState("");
  const [platformsExpanded, setPlatformsExpanded] = useState(false);
  const { user } = useAuth(), feedback = useFeedback();
  const workspace = useTaskWorkspace(board, store, notify);
  const { scope, project, title, query, change, loading, error, platforms, selectScope, selectPlatform } = workspace;
  const layout: TaskLayout = query.pageSize === 50 ? "list" : "cards";
  const order = useBoardOrder(store, notify);
  const results = useRef<HTMLDivElement>(null);
  const appliedQuery = JSON.stringify(board.taskQuery);
  const previousQuery = useRef(appliedQuery);
  useEffect(() => {
    const changed = previousQuery.current !== appliedQuery;
    previousQuery.current = appliedQuery;
    if (changed && active && !selectedId && results.current && results.current.getBoundingClientRect().top < 0) {
      results.current.scrollIntoView({ block: "start", behavior: "instant" });
    }
  }, [active, appliedQuery, selectedId]);
  const canManageArchive = isTaskAdministrator(user);
  const canArchive = (task: ReleaseCandidate) => canManageArchive && (Boolean(task.archivedAt) || taskSignal(task).completed);
  const archive = async (id: string) => {
    const task = board.candidates.find(task => task.id === id);
    if (!task || archivingId || !canArchive(task)) return;
    const restoring = Boolean(task.archivedAt);
    if (!restoring && !await feedback.confirm("归档任务", `归档“${task.title}”？报告和证据会保留，可随时恢复。`, "归档")) return;
    const release = store.holdUpdates();
    setArchivingId(id);
    try {
      const updated = await requestJson<ReleaseCandidate>(`/api/v1/management/tasks/${encodeURIComponent(id)}/archive`, { method: "POST", body: JSON.stringify({ archived: !restoring, expectedUpdatedAt: task.updatedAt }) });
      store.updateTask(updated);
      notify(restoring ? "任务已恢复到历史任务" : "任务已归档");
      await store.refresh({ background: true });
    } catch (error) { notify(error instanceof Error ? error.message : "操作未完成", true); }
    finally { setArchivingId(""); release(); }
  };
  const actionProps = (task: ReleaseCandidate) => ({ onSettings: task.archivedAt ? undefined : onSettings, onDelete, deletingId: deletingId || archivingId, onArchive: canManageArchive ? (id: string) => { void archive(id); } : undefined });
  return <>
    <TaskHero active={active} model={workspace.headerModel} scope={scope} selectScope={selectScope} interactionPaused={Boolean(attention)} openProjectAttention={(projectId, anchor) => setAttention(current => current?.anchor === anchor ? null : { projectId, anchor })} />
    <section className="board-grid" id="execution" aria-busy={loading || order.saving}>
      <p className="board-sr-only" id="board-sort-help">拖动调整顺序，或聚焦后按 Alt 加上、下方向键移动。仅自定义顺序可调整。</p>
      <div className="threads"><div className="project-board"><section className="project-workspace">
        <div className="workspace-head"><div className="workspace-controls">
          <ProjectSwitcher board={board} model={workspace.headerModel} project={project} title={title} scope={scope} order={order} selectScope={selectScope} />
          <div className="platform-filter" role="group" aria-label="按适配平台筛选任务">
            <button type="button" className={`platform-filter-button${!query.platform ? " active" : ""}`} data-platform-filter="all" aria-pressed={!query.platform} onClick={() => selectPlatform("")}>全部</button>
            {platforms.length > 0 && <button type="button" className="platform-filter-button platform-filter-toggle" aria-expanded={platformsExpanded} aria-controls="task-platform-filter-options"
              aria-label={platformsExpanded ? "收起平台筛选" : "展开平台筛选"} title={platformsExpanded ? "收起平台筛选" : "展开平台筛选"} onClick={() => setPlatformsExpanded(value => !value)}><Icon name="chevron" /></button>}
            <div id="task-platform-filter-options" className="platform-filter-options">{platforms.map(target => <button type="button" className={`platform-filter-button${query.platform === target.platform ? " active" : ""}`} key={target.platform}
              hidden={!platformsExpanded && query.platform !== target.platform} data-platform-filter={target.platform} aria-pressed={query.platform === target.platform} onClick={() => selectPlatform(target.platform)}><PlatformIcon platform={target.platform} /><span>{platformLabel(target.platform)}</span></button>)}</div>
          </div>
        </div><TaskAttention board={board} query={query} title={title} request={attention} setRequest={setAttention} active={active} openTask={openTask} /></div>
        <TaskCatalogControls board={board} query={query} layout={layout} change={change} setLayout={value => change({ pageSize: value === "list" ? 50 : 24 })} />
        {error && <div className="task-catalog-error" role="alert">{error}<button type="button" onClick={() => change({ page: query.page })}>重新加载</button></div>}
        <div ref={results} className="task-catalog-results" data-layout={layout} data-empty={!board.candidates.length || undefined} data-loading={loading || undefined}>
          {loading && <span className="task-catalog-loading" role="status">正在读取任务…</span>}
          <div className="thread-grid" id="thread-grid" inert={loading || Boolean(error)}>
            {board.candidates.length ? layout === "cards" ? <div className="task-card-grid">{board.candidates.map(task => <TaskCard key={task.id} board={board} task={task} selected={task.id === selectedId} order={order} focusPlatform={query.platform} openTask={openTask} {...actionProps(task)} />)}</div>
              : <TaskList board={board} order={order} openTask={openTask} actions={actionProps} />
              : <div className="empty"><strong>{board.projects.length ? "当前视图暂无任务" : "还没有项目"}</strong>{board.projects.length ? "切换视图或调整筛选条件。" : "在设置中添加项目后即可新建任务。"}</div>}
          </div>
        </div>
        <TaskCatalogPager board={board} loading={loading} change={change} />
      </section></div></div>
    </section>
  </>;
}
