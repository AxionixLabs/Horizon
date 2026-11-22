import { useEffect, useRef, useState, type CSSProperties } from "react";
import type { WorkflowBoard } from "../../../src/release-testing/types.js";
import { ProjectLogo } from "../../shared/BrandIcon.js";
import type { BoardStore } from "./board-store.js";
import { progressClass, progressClasses, progressLabel, projectStats, targetsForTask } from "./board-model.js";
import { TaskCard } from "./TaskCard.js";
import { useBoardOrder } from "./useBoardOrder.js";
import "./task-board-base.css";
import "./task-board.css";

interface Props {
  board: WorkflowBoard;
  store: BoardStore;
  selectedId: string;
  openTask: (id: string, targetId?: string) => void;
  notify: (message: string, error?: boolean) => void;
}

export function TaskBoard({ board, store, selectedId, openTask, notify }: Props) {
  const [projectId, setProjectId] = useState(() => board.projects[0]?.id ?? "");
  const lastSelection = useRef("");
  useEffect(() => {
    const task = board.candidates.find(item => item.id === selectedId);
    if (task && lastSelection.current !== selectedId) { lastSelection.current = selectedId; setProjectId(task.projectId); }
  }, [board.candidates, selectedId]);
  useEffect(() => {
    if (!board.projects.some(project => project.id === projectId)) setProjectId(board.projects[0]?.id ?? "");
  }, [board.projects, projectId]);
  const project = board.projects.find(item => item.id === projectId) ?? board.projects[0];
  const items = board.candidates.filter(task => task.projectId === project?.id);
  const stats = projectStats(board, items);
  const overall = projectStats(board, board.candidates).progress;
  const selected = board.candidates.find(task => task.id === selectedId) ?? board.candidates[0];
  const queue = board.candidates.filter(task => task.progressStatus === "blocked").slice(0, 4);
  const platformCount = new Set(items.flatMap(task => targetsForTask(board, task).map(target => target.platform))).size;
  const order = useBoardOrder(store, notify);
  const inspect = (id: string, targetId?: string) => {
    const task = board.candidates.find(task => task.id === id);
    if (!task) return;
    setProjectId(task.projectId);
    openTask(id, targetId);
  };
  return <>
    <section className="hero-grid" id="evidence">
      <article className="hero"><div className="hero-copy"><div><div className="eyebrow">测试工作台 / 证据总览</div><h1>每个版本<br /><em>都要有证据</em></h1><p>按项目归组查看任务，进入详情后再处理阶段、适配端和执行记录。</p></div><div className="hero-footer"><div><strong id="hero-active">{board.metrics.activeCandidates}</strong>进行中</div><div><strong id="hero-evidence">{board.evidence.length}</strong>份证据</div><div><strong id="hero-blocked">{board.metrics.blockedCandidates}</strong>项阻塞</div></div></div>
        <div className="signal-map"><div className="signal-heading"><span>整体测试覆盖</span><strong id="coverage-value">{board.candidates.length ? `${overall}%` : "—"}</strong></div><div className="signal-track"><div className="track-line" id="coverage-line" style={{ "--coverage": `${overall}%` } as CSSProperties} /><div className="track-labels" id="track-labels">{board.stages.map(stage => <span key={stage.id} className={stage.selectable === false ? "is-disabled" : ""}>{stage.shortLabel}</span>)}</div></div><div className="stage-ladder" id="stage-ladder">{board.stages.map((stage, index) => <i key={stage.id} className={selected ? progressClasses(board, selected)[index] : stage.selectable === false ? "disabled" : ""} title={stage.selectable === false ? undefined : stage.label} />)}</div></div>
      </article>
      <aside className="queue"><div className="section-head"><div><h2>注意队列</h2><p>需要负责人处理的任务</p></div><a href="#execution">查看全部</a></div><div className="queue-list" id="queue-list">{queue.length ? queue.map(task => <button type="button" key={task.id} className={`queue-item ${progressClass(board, task.currentProgress, task.progressStatus)}`} data-id={task.id} onClick={() => inspect(task.id)}><strong>{task.title}</strong><span>{progressLabel(board, task.currentProgress)}</span></button>) : <div className="queue-empty">暂无阻塞或待处理任务</div>}</div></aside>
    </section>
    <section className="board-grid" id="execution" aria-busy={order.saving}>
      <p className="board-sr-only" id="board-sort-help">拖动调整顺序，或聚焦后按 Alt 加上、下方向键移动。</p>
      <div className="threads"><div className="threads-head"><div className="section-head"><div><div className="section-kicker">执行工作区</div><h2>按项目集查看</h2><p>先选项目集，再从任务卡片进入详情；平台进度直接在任务内推进。</p></div><a href="#evidence">证据索引</a></div><div className="board-summary"><span className="task-count" id="task-count">{items.length} 项任务</span><span className="status-key"><i className="status-dot active" />进行中</span><span className="status-key"><i className="status-dot blocked" />待处理</span><span className="board-order-status" role="status">{order.saving ? "正在保存顺序…" : ""}</span></div></div>
        <div className="project-board"><aside className="project-directory" id="projects" aria-label="项目集目录"><div className="directory-head"><span>项目集目录</span><small>按业务线归档</small></div><div className="project-directory-list" id="project-filter">{board.projects.map(value => {
          const tasks = board.candidates.filter(task => task.projectId === value.id), summary = projectStats(board, tasks);
          return <button type="button" key={value.id} className={`project-filter-item${project?.id === value.id ? " active" : ""}${order.className(value.id)}`} data-project-filter={value.name} data-project-id={value.id} data-project-drag={value.name} aria-pressed={project?.id === value.id} aria-label={`项目集 ${value.name}，可拖动调整顺序`} aria-describedby="board-sort-help" title="拖动或 Alt + 上下方向键调整项目集顺序" {...order.bind({ kind: "projects" }, value.id)} onClick={() => setProjectId(value.id)} onKeyDown={event => order.keyboard({ kind: "projects" }, value.id, event)}>
            <ProjectLogo project={value} /><strong>{value.name}</strong><span className="tab-count">{tasks.length}</span><small>{summary.pending ? `${summary.pending} 项待处理` : summary.completed === tasks.length && tasks.length ? "全部完成" : `${summary.active} 项进行中`}</small><span className="directory-bar"><i className={summary.pending ? "warn" : ""} style={{ width: `${summary.progress}%` }} /></span>
          </button>;
        })}</div></aside>
          <section className="project-workspace"><div className="workspace-head"><div><div className="section-kicker">当前项目集</div><h2 id="project-workspace-title">{project ? <><ProjectLogo project={project} /><span>{project.name}</span></> : "选择项目集"}</h2><p id="project-workspace-meta">{!project ? "从左侧项目集目录开始查看任务。" : !items.length ? "这个项目集还没有任务。" : `${items.length} 项任务 · ${platformCount} 个适配平台 · 拖动卡片可调整任务顺序`}</p></div><div className="workspace-summary" id="workspace-summary" hidden={!items.length} aria-label="项目集统计">{[[items.length, "任务总数"], [stats.active, "进行中"], [stats.pending, "待处理"], [`${stats.progress}%`, "整体完成度"]].map(([value, label]) => <div className="workspace-stat" key={label}><strong>{value}</strong><span>{label}</span></div>)}</div></div>
            <div className="thread-grid" id="thread-grid">{items.length ? <div className="task-card-grid">{items.map(task => <TaskCard key={task.id} board={board} task={task} selected={task.id === selectedId} order={order} openTask={inspect} />)}</div> : <div className="empty"><strong>{project ? "还没有任务" : "还没有项目集"}</strong>{project ? "创建任务后，这里会展示任务卡片。" : "先创建项目集，再建立测试任务。"}</div>}</div>
          </section>
        </div>
      </div>
    </section>
  </>;
}
