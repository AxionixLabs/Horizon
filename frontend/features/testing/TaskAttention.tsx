import { useMemo, useState } from "react";
import type { WorkflowBoard } from "../../../src/release-testing/types.js";
import "./task-attention.css";

const PAGE_SIZE = 3;

export function TaskAttention({ board, openTask }: { board: WorkflowBoard; openTask: (id: string) => void }) {
  const [page, setPage] = useState(0);
  const tasks = useMemo(() => board.candidates.filter(task => task.progressStatus === "blocked" || task.progressStatus === "paused").sort((left, right) => left.priority.localeCompare(right.priority)), [board.candidates]);
  const pages = Math.ceil(tasks.length / PAGE_SIZE);
  const current = Math.min(page, Math.max(0, pages - 1));
  const footer = <div className="hero-footer"><div><strong id="hero-active">{board.metrics.activeCandidates}</strong>进行中</div><div><strong id="hero-evidence">{board.evidence.length}</strong>份证据</div>{!tasks.length && <div><strong id="hero-blocked">{board.metrics.blockedCandidates}</strong>项阻塞</div>}</div>;

  if (!tasks.length) return <div className="hero-copy">
    <div><div className="eyebrow">测试工作台 / 证据总览</div><h1>每个版本<br /><em>都要有证据</em></h1><p>按项目归组查看任务，进入详情后再处理阶段、适配平台和执行记录。</p></div>
    {footer}
  </div>;

  return <div className="hero-copy hero-attention">
    <div className="attention-heading"><h1>注意事项</h1><span>{tasks.length} 项任务待处理</span></div>
    <div className="attention-list" aria-label="需要处理的任务">
      {tasks.slice(current * PAGE_SIZE, (current + 1) * PAGE_SIZE).map(task => <button type="button" className={`attention-task${task.progressStatus === "paused" ? " is-paused" : ""}`} key={task.id} data-attention-task={task.id} onClick={() => openTask(task.id)}>
        <span className={`attention-priority priority-${task.priority}`}>{task.priority}</span>
        <span className="attention-task-copy"><strong title={task.title}>{task.title}</strong><small title={task.blockers.join("；")}>
          {board.projects.find(project => project.id === task.projectId)?.name ?? "项目"} · {task.owner || "未分配负责人"} · {task.progressStatus === "paused" ? "已暂停，等待恢复" : task.blockers[0] || "进度受阻，查看任务详情"}
        </small></span>
        <svg viewBox="0 0 18 18" aria-hidden="true"><path d="M5 13 13 5M5 5h8v8" /></svg>
      </button>)}
    </div>
    <div className="attention-footer">{footer}{pages > 1 && <div className="attention-pager" aria-label="注意事项翻页">
      <span aria-live="polite">{current + 1} / {pages}</span>
      <button type="button" aria-label="上一页注意事项" disabled={current === 0} onClick={() => setPage(current - 1)}><svg viewBox="0 0 18 18" aria-hidden="true"><path d="m11 5-4 4 4 4" /></svg></button>
      <button type="button" aria-label="下一页注意事项" disabled={current === pages - 1} onClick={() => setPage(current + 1)}><svg viewBox="0 0 18 18" aria-hidden="true"><path d="m7 5 4 4-4 4" /></svg></button>
    </div>}</div>
  </div>;
}
