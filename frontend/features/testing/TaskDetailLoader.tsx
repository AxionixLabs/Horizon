import { useEffect, useRef, useSyncExternalStore } from "react";
import type { WorkflowBoard } from "../../../src/release-testing/types.js";
import { Dialog } from "../../shared/Dialog.js";
import type { BoardStore } from "./board-store.js";
import { TaskDetail } from "./TaskDetail.js";

export function TaskDetailLoader({ board, store, taskId, focusedTarget, onClose }: { board: WorkflowBoard; store: BoardStore; taskId: string; focusedTarget: string; onClose: () => void }) {
  const { detail, detailLoading, detailError, detailDeleted } = useSyncExternalStore(store.subscribe, store.getSnapshot);
  const close = useRef<HTMLButtonElement>(null);
  useEffect(() => { store.selectDetail(taskId); return () => store.selectDetail(""); }, [store, taskId]);
  if (detail?.task.id === taskId) return <TaskDetail board={{ ...board, candidates: detailDeleted ? [] : [detail.task], evidence: detail.evidence, attachments: detail.attachments }} store={store}
    taskId={taskId} focusedTarget={focusedTarget} onClose={onClose} readError={detailError} />;
  return <Dialog id="task-detail-loading" titleId="evidence-title" className="evidence-dialog detail-loading-dialog" backdropClassName="evidence-modal" initialFocus={close} onClose={onClose}>
    <header><h2 id="evidence-title">任务详情</h2><button ref={close} type="button" className="detail-button" onClick={onClose}>关闭</button></header>
    <div className="detail-loading-content" role="status" aria-busy={detailLoading}>{detailLoading ? "正在读取任务…" : detailError || "任务不存在"}
      {!detailLoading && !detailDeleted && <button type="button" className="detail-button" onClick={() => void store.refreshDetail()}>重试</button>}
    </div>
  </Dialog>;
}
