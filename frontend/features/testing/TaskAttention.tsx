import { taskWorkflow } from "../../../src/release-testing/workflow-profiles.js";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { platformLabel } from "../../../src/release-testing/catalog.js";
import { WORKFLOW_PROGRESS_LABELS, type WorkflowBoard } from "../../../src/release-testing/types.js";
import { PlatformIcon } from "../../shared/BrandIcon.js";
import { useAnchoredPopover } from "../../shared/useAnchoredPopover.js";
import { ATTENTION_LABELS, attentionQueue, type AttentionKind } from "./task-attention-model.js";
import { DEFAULT_TASK_QUERY, type TaskQuery, type TaskWorkspaceBoard } from "../../../src/release-testing/task-catalog.js";
import { loadBoard } from "./board-store.js";
import "./task-attention.css";

export interface AttentionRequest { anchor: HTMLElement; projectId?: string; }

function SignalIcon({ kind }: { kind: AttentionKind }) {
  return <svg className={`attention-signal attention-signal-${kind}`} viewBox="0 0 24 24" aria-hidden="true">
    {kind === "blocked" ? <><path d="M17 4a9 9 0 1 0 0 16M19 7v10" /><circle className="attention-traveler" cx="12" cy="3" r="2" /></>
      : kind === "paused" ? <><circle cx="12" cy="12" r="9" /><path className="attention-hold-a" d="M9 8v8" /><path className="attention-hold-b" d="M15 8v8" /></>
      : <><path d="M3 8h10M3 16h10M3 12h17m-5-5 5 5-5 5" /><path className="attention-flow" d="M3 12h7" /></>}
  </svg>;
}

function AttentionPopup({ request, query, board, title, close, openTask }: {
  request: AttentionRequest; query: TaskQuery; board: WorkflowBoard; title: string;
  close: (restore?: boolean) => void; openTask: (id: string, targetId?: string) => void;
}) {
  const root = useRef<HTMLDivElement>(null), anchor = useRef(request.anchor), popup = useRef<HTMLDivElement>(null);
  const [filter, setFilter] = useState<AttentionKind | "all">("all");
  const [page, setPage] = useState(0);
  const [result, setResult] = useState<TaskWorkspaceBoard>(), [loading, setLoading] = useState(true), [error, setError] = useState(""), [retry, setRetry] = useState(0);
  const queryKey = JSON.stringify(query);
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true); setError("");
    void loadBoard(controller.signal, { ...query, view: "attention", attention: filter === "all" ? "" : filter, page: page + 1, pageSize: 6 }).then(value => {
      if (!controller.signal.aborted) { setResult(value); setLoading(false); }
    }, error => { if (!controller.signal.aborted) { setError(error instanceof Error ? error.message : "暂时无法读取"); setLoading(false); } });
    return () => controller.abort();
  }, [queryKey, filter, page, retry, board]);
  const visible = attentionQueue(board, result?.candidates ?? [], query.platform).map(entry => ({ ...entry, signals: entry.signals.filter(signal => filter === "all" || signal.kind === filter) }));
  const total = result?.taskPage.total ?? 0, pages = Math.max(1, Math.ceil(total / 6)), current = (result?.taskPage.page ?? 1) - 1;
  useAnchoredPopover(true, root, anchor, popup, close, { minWidth: 460, maxHeight: 520, align: request.projectId ? "start" : "end" });
  useLayoutEffect(() => { popup.current?.querySelector<HTMLButtonElement>("button")?.focus({ preventScroll: true }); }, []);
  const latestClose = useRef(close); latestClose.current = close;
  useEffect(() => {
    const hero = request.anchor.closest<HTMLElement>(".task-hero");
    if (!hero) return;
    const observer = new MutationObserver(() => { if (hero.dataset.collapsed === "true") latestClose.current(); });
    observer.observe(hero, { attributes: true, attributeFilter: ["data-collapsed"] });
    return () => observer.disconnect();
  }, [request.anchor]);
  useEffect(() => { if (!request.anchor.isConnected || request.anchor.hidden) close(); });
  return <div ref={root}><div ref={popup} popover="manual" className="attention-popover" role="dialog" aria-label="注意队列">
    <header className="attention-heading"><div><strong>注意队列 <small>{result?.taskPage.attentionCounts.all ?? 0} 项任务</small></strong><p>{title}</p></div><button type="button" className="attention-close" aria-label="关闭注意队列" onClick={() => close(true)}><svg viewBox="0 0 20 20" aria-hidden="true"><path d="m5 5 10 10M15 5 5 15" /></svg></button></header>
    <div className="attention-filters" role="group" aria-label="按事项筛选">{(["all", "blocked", "paused", "ready"] as const).map(kind => <button type="button" key={kind} aria-pressed={filter === kind} onClick={() => { setFilter(kind); setPage(0); }}>{kind !== "all" && <SignalIcon kind={kind} />}<span>{kind === "all" ? "全部" : ATTENTION_LABELS[kind]}</span><small>{result?.taskPage.attentionCounts[kind] ?? 0}</small></button>)}</div>
    <div className="attention-list" aria-busy={loading}>{loading ? <div className="attention-empty" role="status">正在读取事项…</div> : error ? <div className="attention-empty" role="alert">{error}<button type="button" onClick={() => setRetry(value => value + 1)}>重试</button></div> : visible.length ? visible.map(({ task, signals }) => <article key={task.id} className="attention-task">
      <h3>{task.title}</h3><p className="attention-meta">{board.projects.find(project => project.id === task.projectId)?.name} · {task.priority} · {task.owner || "未分配"}</p>
      {signals.map(signal => {
        const target = board.targets.find(target => target.id === signal.targetId);
        const label = target ? platformLabel(target.platform) : "平台";
        return <button className="attention-platform" type="button" key={signal.targetId} data-kind={signal.kind} aria-label={`打开 ${task.title} ${label} ${ATTENTION_LABELS[signal.kind]}`} onClick={() => { close(); openTask(task.id, signal.targetId); }}>
          <SignalIcon kind={signal.kind} /><span className="attention-platform-copy"><span className="attention-platform-title">{target && <PlatformIcon platform={target.platform} />}<strong>{label}</strong><span>{taskWorkflow(task, board.projects).stages.find(stage => stage.id === signal.progress.currentProgress)?.label ?? WORKFLOW_PROGRESS_LABELS[signal.progress.currentProgress]}</span><b>{ATTENTION_LABELS[signal.kind]}</b></span><span className="attention-reason">{signal.kind === "ready" ? "当前阶段已完成，可进入下一阶段" : signal.progress.blockers.join("；") || (signal.kind === "paused" ? "任务暂停，等待恢复" : "当前平台有待修复项")}</span></span><span aria-hidden="true">›</span>
        </button>;
      })}
    </article>) : <div className="attention-empty">当前范围暂无{filter === "all" ? "需要处理的事项" : ATTENTION_LABELS[filter] + "事项"}</div>}</div>
    <footer className="attention-footer"><span>选择平台查看详情</span><div><button type="button" disabled={loading || current === 0} aria-label="上一页事项" onClick={() => setPage(current - 1)}>‹</button><span>{current + 1} / {pages}</span><button type="button" disabled={loading || current + 1 === pages} aria-label="下一页事项" onClick={() => setPage(current + 1)}>›</button></div></footer>
  </div></div>;
}

export function TaskAttention({ board, query, title, request, setRequest, active, openTask }: {
  board: TaskWorkspaceBoard; query: TaskQuery; title: string; active: boolean;
  request: AttentionRequest | null; setRequest: (request: AttentionRequest | null) => void;
  openTask: (id: string, targetId?: string) => void;
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  const { all: total, blocked, paused, ready } = board.taskPage.attentionCounts;
  const applied = board.taskQuery;
  const scope = JSON.stringify([applied.q, applied.projectId, applied.business, applied.platform, applied.ownerId, applied.stage, applied.priority, applied.mine, applied.unassigned]);
  const previous = useRef({ scope, total });
  const [reminder, setReminder] = useState({ scope, active: total > 0 });
  const opened = request?.anchor === trigger.current;
  useEffect(() => {
    if (opened || !total || previous.current.scope !== scope) setReminder({ scope, active: false });
    else if (total > previous.current.total) setReminder({ scope, active: true });
    previous.current = { scope, total };
  }, [scope, total, opened]);
  const kind = !total ? "idle" : blocked ? "blocked" : paused ? "paused" : "ready";
  const description = total ? `注意队列：共 ${total} 项任务，待修复 ${blocked} 项，已暂停 ${paused} 项，待推进 ${ready} 项` : "注意队列：暂无需要处理的事项";
  const project = request?.projectId ? board.projects.find(project => project.id === request.projectId) : undefined;
  const selectedQuery = request?.projectId ? { ...DEFAULT_TASK_QUERY, projectId: request.projectId } : query;
  const close = (restore = false) => {
    const anchor = request?.anchor;
    setRequest(null);
    if (restore) (anchor?.isConnected && !anchor.hidden && !anchor.closest("[inert]") ? anchor : trigger.current)?.focus({ preventScroll: true });
  };
  useEffect(() => { if (!active) setRequest(null); }, [active, setRequest]);
  return <div className="task-attention">
    <button type="button" className="attention-trigger" ref={trigger} aria-haspopup="dialog" aria-expanded={opened} aria-label={description} title={description}
      data-attention={kind} data-reminding={active && !request && reminder.scope === scope && reminder.active && total > 0 || undefined}
      onClick={event => setRequest(opened ? null : { anchor: event.currentTarget })}>
      <svg className="attention-queue-icon" viewBox="0 0 20 20" aria-hidden="true"><path d="M6 4h11M2 4h.01" /><path d="M6 10h11M2 10h.01" /><path d="M6 16h11M2 16h.01" /></svg><span>注意队列</span><small aria-hidden="true">{total > 99 ? "99+" : total}</small>
    </button>
    {active && request && <AttentionPopup key={request.projectId ?? "workspace"} request={request} query={selectedQuery} board={board} title={request.projectId ? `${project?.name ?? "项目已移除"} · 全部平台` : `${title} · ${query.platform ? platformLabel(query.platform) : "全部平台"}`} close={close} openTask={openTask} />}
  </div>;
}
