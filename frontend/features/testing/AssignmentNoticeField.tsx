import { TASK_NOTIFICATION_DESTINATIONS } from "../../../src/release-testing/notification-destinations.js";
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { AssignmentReceipt, AssignmentStatus } from "../../../src/release-testing/assignment-model.js";
import type { ProjectBusiness } from "../../../src/release-testing/project-business.js";
import { requestJson } from "../../shared/api.js";
import { useAnchoredPopover } from "../../shared/useAnchoredPopover.js";
import "./assignment-notice.css";

const labels: Record<AssignmentReceipt["status"], string> = { pending: "待发送", queued: "已入队", processing: "发送中", retrying: "重试中",
  sent: "已发送", failed: "发送失败", enqueue_failed: "入队失败", cancelled: "已取消", skipped: "已跳过", muted: "未通知", disabled: "派发通知未启用" };
const pending = new Set(["pending", "queued", "processing", "retrying"]);
const time = (value: string) => new Date(value).toLocaleString("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });

export function AssignmentNoticeField({ children, business, ownerId, changed, notify, onNotify, taskId, version, disabled }: {
  children: ReactNode; business: ProjectBusiness; ownerId: string; changed: boolean; notify: boolean; onNotify: (value: boolean) => void;
  taskId?: string; version?: string; disabled: boolean;
}) {
  const [enabled, setEnabled] = useState<boolean>();
  const [status, setStatus] = useState<AssignmentStatus>();
  const [error, setError] = useState("");
  const [retrying, setRetrying] = useState(false), [open, setOpen] = useState(false);
  const readRevision = useRef(0);
  const retryActive = useRef(false);
  const root = useRef<HTMLDivElement>(null), trigger = useRef<HTMLButtonElement>(null), menu = useRef<HTMLDivElement>(null);
  useAnchoredPopover(open, root, trigger, menu, restore => { setOpen(false); if (restore) trigger.current?.focus(); }, { minWidth: 300, maxHeight: 340 });
  useEffect(() => {
    const controller = new AbortController();
    void requestJson<{ enabled: boolean }>("/api/v1/management/assignment-notifications", { signal: controller.signal })
      .then(value => setEnabled(value.enabled === true)).catch(() => { if (!controller.signal.aborted) setEnabled(false); });
    return () => controller.abort();
  }, []);
  useEffect(() => {
    if (!taskId) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const read = async () => {
      if (retryActive.current) { timer = setTimeout(() => void read(), 1500); return; }
      const revision = ++readRevision.current;
      let interval = 15000;
      try {
        const value = await requestJson<AssignmentStatus>(`/api/v1/management/tasks/${encodeURIComponent(taskId)}/assignment-notifications`, { signal: controller.signal });
        if (!controller.signal.aborted && revision === readRevision.current) { setStatus(value); setError(""); if (value.current && pending.has(value.current.status)) interval = 1500; }
      } catch { if (!controller.signal.aborted && revision === readRevision.current) setError("通知状态暂不可用"); }
      if (!controller.signal.aborted) timer = setTimeout(() => void read(), interval);
    };
    void read();
    return () => { ++readRevision.current; controller.abort(); clearTimeout(timer); };
  }, [taskId, version]);
  const retry = async () => {
    if (!taskId || !status?.current?.canRetry || retryActive.current || disabled || changed) return;
    retryActive.current = true;
    setRetrying(true); setError("");
    const revision = ++readRevision.current;
    try {
      const result = await requestJson<AssignmentStatus>(`/api/v1/management/tasks/${encodeURIComponent(taskId)}/assignment-notifications/retry`, { method: "POST", body: JSON.stringify({ id: status.current.id }) });
      if (revision === readRevision.current) setStatus(result);
    }
    catch (error) { if (revision === readRevision.current) setError(error instanceof Error ? error.message : "暂未完成重试，请稍后查看结果"); }
    finally { retryActive.current = false; setRetrying(false); }
  };
  const current = status?.current;
  const draftNotification = changed && Boolean(ownerId);
  const message = draftNotification ? enabled === undefined ? "读取通知配置…" : !enabled ? "派发通知未启用" : notify ? `保存后通知 · ${TASK_NOTIFICATION_DESTINATIONS[business].label}` : "仅保存分配"
    : changed ? taskId ? "保存后清空主责" : "" : error || (current ? `${labels[current.status]}${current.status === "sent" ? ` · ${time(current.updatedAt)}` : ""}` : "");
  const records = status?.history ?? [];
  const busy = retrying || (!changed && current && pending.has(current.status));
  return <div className="assignment-owner-field" ref={root}>
    {children}
    {draftNotification && <label className="assignment-notify-choice"><input type="checkbox" checked={notify && Boolean(enabled)} disabled={disabled || !enabled} onChange={event => onNotify(event.target.checked)} /><span>群内通知</span></label>}
    <div className="assignment-notice-line" data-state={error ? "failed" : changed ? "draft" : current?.status}>
      <span className="assignment-notice-state" role="status" title={message}>{busy && <i className="assignment-notice-spinner" aria-hidden="true" />}{message}</span>
      {!changed && current?.canRetry && <button type="button" className="assignment-notice-retry" disabled={disabled || retrying} onClick={() => void retry()}>重试</button>}
      {records.length > 0 && <button type="button" ref={trigger} className="assignment-notice-history" aria-label="派发通知记录" aria-expanded={open} disabled={disabled} onClick={() => setOpen(value => !value)} title="派发通知记录"><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3 7a7 7 0 1 1 0 6M3 2v5h5m2-1v4l3 2" /></svg></button>}
    </div>
    <div ref={menu} className="assignment-history-popover" popover="manual" data-dialog-popup aria-hidden={!open} inert={!open}>
      <div className="assignment-history-heading"><strong>派发通知</strong><button type="button" aria-label="关闭派发通知记录" onClick={() => { setOpen(false); trigger.current?.focus(); }}>×</button></div>
      <ol>{records.map(record => <li key={record.id} data-state={record.status}><div><strong>{record.owner}</strong><span>{labels[record.status]}</span></div><p>{record.sender} · {record.destination}</p><time dateTime={record.createdAt}>{time(record.createdAt)}</time></li>)}</ol>
    </div>
  </div>;
}
