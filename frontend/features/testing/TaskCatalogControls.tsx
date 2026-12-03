import { useEffect, useRef, useState } from "react";
import { TASK_TYPE_OPTIONS } from "../../../src/release-testing/task-types.js";
import { taskStageOptions, parseTaskQuery, type TaskQuery, type TaskWorkspaceBoard } from "../../../src/release-testing/task-catalog.js";
import { Select } from "../../shared/Select.js";
import { TaskActionableTab } from "./TaskActionableTab.js";
import { platformStorageKey } from "../../../src/branding.js";

export type TaskLayout = "cards" | "list";
export const TASK_VIEW_LABELS = { active: "当前任务", actionable: "待我处理", history: "历史任务", archived: "已归档" } as const;
type SavedView = { name: string; query: TaskQuery };
function readViews(): SavedView[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(platformStorageKey("task-views")) ?? "[]");
    if (!Array.isArray(value)) return [];
    return value.slice(0, 8).flatMap(item => {
      if (!item || typeof item.name !== "string" || typeof item.query !== "object") return [];
      try { return [{ name: item.name.slice(0, 24), query: parseTaskQuery(new URLSearchParams(item.query)) }]; } catch { return []; }
    });
  } catch { return []; }
}

export function TaskCatalogControls({ board, query, layout, change, setLayout }: {
  board: TaskWorkspaceBoard; query: TaskQuery; layout: TaskLayout; change: (query: Partial<TaskQuery>) => void; setLayout: (layout: TaskLayout) => void;
}) {
  const [search, setSearch] = useState(query.q), [saved, setSaved] = useState(readViews), [name, setName] = useState("");
  const menu = useRef<HTMLDivElement>(null);
  useEffect(() => setSearch(query.q), [query.q]);
  const persist = (next: SavedView[]) => {
    setSaved(next);
    try { localStorage.setItem(platformStorageKey("task-views"), JSON.stringify(next)); } catch { /* Optional preference storage. */ }
  };
  const save = () => {
    const label = name.trim();
    if (!label) return;
    persist([...saved.filter(view => view.name !== label), { name: label, query: { ...query, page: 1 } }].slice(-8));
    menu.current?.hidePopover(); setName("");
  };
  const filtered = Boolean(query.q || query.ownerId || query.unassigned || query.priority || query.taskType || query.stage || query.mine || query.platform);
  return <div className="task-catalog-controls">
    <div className="task-catalog-view-row"><nav className="task-catalog-views" aria-label="任务工作区">{Object.entries(TASK_VIEW_LABELS).map(([view, label]) => view === "actionable"
      ? <TaskActionableTab key={view} board={board} selected={query.view === view} onClick={() => change({ view, sort: "manual", pageSize: 24 })} />
      : <button type="button" key={view} aria-current={query.view === view ? "page" : undefined}
      onClick={() => change({ view: view as TaskQuery["view"], sort: view === "history" || view === "archived" ? "updated" : "manual", pageSize: view === "history" || view === "archived" ? 50 : 24 })}>{label}<small>{board.taskPage.counts[view as keyof typeof TASK_VIEW_LABELS]}</small></button>)}</nav>
      <div className="task-layout-switch" role="group" aria-label="任务显示方式"><button type="button" aria-label="卡片视图" title="卡片视图" aria-pressed={layout === "cards"} onClick={() => setLayout("cards")}><svg viewBox="0 0 20 20" aria-hidden="true"><rect x="3" y="3" width="5" height="5" rx="1"/><rect x="12" y="3" width="5" height="5" rx="1"/><rect x="3" y="12" width="5" height="5" rx="1"/><rect x="12" y="12" width="5" height="5" rx="1"/></svg></button><button type="button" aria-label="列表视图" title="列表视图" aria-pressed={layout === "list"} onClick={() => setLayout("list")}><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3 5h14M3 10h14M3 15h14"/></svg></button></div>
    </div>
    <div className="task-catalog-filters">
      <form className="task-search" role="search" onSubmit={event => { event.preventDefault(); change({ q: search.trim() }); }}><input type="search" aria-label="搜索任务" placeholder="任务名称或编号" maxLength={160} value={search} onChange={event => { setSearch(event.target.value); if (!event.target.value) change({ q: "" }); }} /><button type="submit" aria-label="搜索任务" title="搜索"><svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="8" cy="8" r="5"/><path d="m12 12 5 5"/></svg></button></form>
      <Select id="task-filter-owner" label="主责" value={query.unassigned ? "__unassigned__" : query.ownerId} placeholder="全部主责" searchable options={[{ value: "", label: "全部主责" }, { value: "__unassigned__", label: "未分配" }, ...(board.personnel ?? []).map(person => ({ value: person.id, label: person.name }))]} onChange={ownerId => change({ ownerId: ownerId === "__unassigned__" ? "" : ownerId, unassigned: ownerId === "__unassigned__", mine: false })} />
      <Select id="task-filter-stage" label="阶段" value={query.stage} placeholder="全部阶段" options={[{ value: "", label: "全部阶段" }, ...taskStageOptions(board.projects, query.projectId, query.business)]} onChange={stage => change({ stage })} />
      <Select id="task-filter-type" menuMinWidth={220} label="任务类型" value={query.taskType} placeholder="全部类型" options={[{ value: "", label: "全部类型", count: Object.values(board.taskPage.taskTypeCounts).reduce((sum, count) => sum + count, 0) }, ...TASK_TYPE_OPTIONS.map(({ value, label, group }) => ({ value, label, group, count: board.taskPage.taskTypeCounts[value] }))]} onChange={taskType => change({ taskType })} />
      <Select id="task-filter-priority" label="优先级" value={query.priority} placeholder="全部优先级" options={[{ value: "", label: "全部优先级" }, ...["P0", "P1", "P2", "P3"].map(value => ({ value, label: value }))]} onChange={priority => change({ priority })} />
      <Select id="task-filter-sort" label="排序" value={query.sort} options={[{ value: "manual", label: "自定义顺序" }, { value: "updated", label: "最近更新" }, { value: "created", label: "最新创建" }, { value: "priority", label: "优先级" }]} onChange={sort => change({ sort: sort as TaskQuery["sort"] })} />
    </div>
    <div className="task-catalog-shortcuts"><button type="button" className="task-filter-mine" aria-pressed={query.mine} onClick={() => change({ mine: !query.mine, ownerId: "", unassigned: false })}>我负责的</button>
      {saved.map(view => <span className="task-saved-view" key={view.name}><button type="button" title={view.name} onClick={() => change({ ...view.query, page: 1 })}>{view.name}</button><button type="button" aria-label={`删除视图 ${view.name}`} onClick={() => persist(saved.filter(item => item.name !== view.name))}>×</button></span>)}
      <button type="button" popoverTarget="task-save-view" className="task-save-view-trigger">保存筛选</button>
      {filtered && <button type="button" className="task-reset-filters" onClick={() => change({ q: "", ownerId: "", priority: "", taskType: "", stage: "", mine: false, unassigned: false, platform: "" })}>清除筛选</button>}
      <span className="task-result-count" aria-live="polite">{board.taskPage.total} 项任务</span>
    </div>
    <div id="task-save-view" ref={menu} popover="auto" className="task-save-view-popover"><form onSubmit={event => { event.preventDefault(); save(); }}><label>视图名称<input value={name} onChange={event => setName(event.target.value)} maxLength={24} placeholder="例如：我的待签发" required /></label><button type="submit" disabled={!name.trim()}>保存</button></form></div>
  </div>;
}

export function TaskCatalogPager({ board, loading, change }: { board: TaskWorkspaceBoard; loading: boolean; change: (query: Partial<TaskQuery>) => void }) {
  const { page, pageSize, total } = board.taskPage, pages = Math.max(1, Math.ceil(total / pageSize));
  const [value, setValue] = useState(String(page));
  useEffect(() => setValue(String(page)), [page]);
  return <footer className="task-catalog-pager"><span>{total ? (page - 1) * pageSize + 1 : 0}–{Math.min(total, page * pageSize)} / {total}</span><div>
    <button type="button" aria-label="上一页任务" disabled={loading || page <= 1} onClick={() => change({ page: page - 1 })}>上一页</button>
    <form onSubmit={event => { event.preventDefault(); const next = Number(value); if (Number.isInteger(next) && next >= 1 && next <= pages) change({ page: next }); }}><input aria-label="任务页码" inputMode="numeric" value={value} onChange={event => setValue(event.target.value)} onBlur={() => setValue(String(page))} /><span>/ {pages}</span></form>
    <button type="button" aria-label="下一页任务" disabled={loading || page >= pages} onClick={() => change({ page: page + 1 })}>下一页</button>
  </div></footer>;
}
