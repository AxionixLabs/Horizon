import { useEffect, useRef, useState } from "react";
import type { TaskWorkspaceBoard } from "../../../src/release-testing/task-catalog.js";

export function TaskActionableTab({ board, selected, onClick }: { board: TaskWorkspaceBoard; selected: boolean; onClick: () => void }) {
  const count = board.taskPage.counts.actionable, p0 = board.taskPage.actionableP0Count;
  // Use the applied response, not an in-flight filter. Views, sorting and paging share counts.
  const query = board.taskQuery;
  const scope = JSON.stringify([query.q, query.projectId, query.business, query.platform, query.ownerId, query.stage, query.priority, query.mine, query.unassigned]);
  const previous = useRef({ scope, count });
  const [pulse, setPulse] = useState(0);
  useEffect(() => {
    if (previous.current.scope !== scope || !count) setPulse(0);
    else if (count > previous.current.count && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) setPulse(value => value + 1);
    previous.current = { scope, count };
  }, [scope, count]);
  const description = count ? `待我处理：共 ${count} 项，其中 P0 ${p0} 项` : "待我处理：暂无待处理事项";
  return <button type="button" className="task-actionable-tab" data-attention={count ? p0 ? "urgent" : "pending" : "idle"}
    aria-current={selected ? "page" : undefined} aria-label={description} title={description} onClick={onClick}>
    <span className="task-actionable-content">待我处理<small aria-hidden="true">{count > 99 ? "99+" : count}</small>
      {pulse > 0 && <span key={pulse} className="task-actionable-pulse" aria-hidden="true" onAnimationEnd={() => setPulse(0)} />}
    </span>
  </button>;
}
