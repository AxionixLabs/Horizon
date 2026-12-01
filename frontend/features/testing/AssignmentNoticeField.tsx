import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import type { AssignmentReceipt, AssignmentStatus } from "../../../src/release-testing/assignment-model.js";
import { requestJson } from "../../shared/api.js";
import { useAnchoredPopover } from "../../shared/useAnchoredPopover.js";
import { AssignmentNotificationDialog } from "./AssignmentNotificationDialog.js";
import { TaskFieldFeedback } from "./TaskDetailFeedback.js";
import "./assignment-notice.css";

const labels: Record<AssignmentReceipt["status"], string> = { pending: "待发送", queued: "已入队", processing: "发送中", retrying: "重试中",
  sent: "已发送", failed: "发送失败", enqueue_failed: "入队失败", cancelled: "已取消", skipped: "已跳过", ready: "待通知", disabled: "派发通知未启用" };
const pending = new Set(["pending", "queued", "processing", "retrying"]);
const time = (value: string) => new Date(value).toLocaleString("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });

export function AssignmentNoticeField({ children, ownerId, changed, taskId, version, disabled }: {
  children: ReactNode; ownerId: string; changed: boolean; taskId?: string; version?: string; disabled: boolean;
}) {
  const messageId = useId();
  const [enabled, setEnabled] = useState<boolean>();
  const [status, setStatus] = useState<AssignmentStatus>(), [error, setError] = useState("");
  const [open, setOpen] = useState(false), [dialog, setDialog] = useState<"preview" | "history">();
  const root = useRef<HTMLDivElement>(null), trigger = useRef<HTMLButtonElement>(null), menu = useRef<HTMLDivElement>(null);
  const noticeAnchor = useRef<HTMLSpanElement>(null);
  useAnchoredPopover(open, root, trigger, menu, restore => { setOpen(false); if (restore) trigger.current?.focus(); }, { minWidth: 160, maxHeight: 140 });
  useEffect(() => {
    const controller = new AbortController();
    void requestJson<{ enabled: boolean }>("/api/v1/management/assignment-notifications", { signal: controller.signal })
      .then(value => setEnabled(value.enabled === true)).catch(() => { if (!controller.signal.aborted) setEnabled(false); });
    return () => controller.abort();
  }, []);
  useEffect(() => {
    if (!taskId || dialog) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const read = async () => {
      let interval = 15000;
      try {
        const value = await requestJson<AssignmentStatus>(`/api/v1/management/tasks/${encodeURIComponent(taskId)}/assignment-notifications`, { signal: controller.signal });
        if (!controller.signal.aborted) { setStatus(value); setError(""); if (value.current && pending.has(value.current.status)) interval = 1500; }
      } catch { if (!controller.signal.aborted) setError("通知状态暂不可用"); }
      if (!controller.signal.aborted) timer = setTimeout(() => void read(), interval);
    };
    void read();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [taskId, version, dialog]);
  const current = !changed && status?.current?.content.ownerId === ownerId ? status.current : undefined;
  const busy = !!current && pending.has(current.status);
  const reason = !ownerId ? "请先指定主责" : !taskId || changed ? "保存后可手动通知" : enabled === undefined ? "正在读取通知配置" : !enabled ? "派发通知未启用" : busy ? "通知正在发送" : "";
  const message = changed || !taskId ? ownerId ? "保存后可手动通知" : "请先指定主责" : error || (current ? `${labels[current.status]}${current.status === "sent" ? ` · ${time(current.updatedAt)}` : ""}` : reason || "待通知");
  const show = (page: "preview" | "history") => { setOpen(false); setDialog(page); };
  return <div className="assignment-owner-field" ref={root} data-has-history={!!status?.history.length}>
    {children}
    <span ref={noticeAnchor} className="assignment-notify-anchor" tabIndex={!!reason || !!error || current?.status === "sent" ? 0 : undefined} aria-label={message}>
      {current?.status === "sent" ? <span className="assignment-notified">已通知</span> : <button type="button" className="assignment-notify-action" disabled={disabled || !!reason || !!error}
        aria-describedby={messageId} onClick={() => show(current?.canRetry ? "history" : "preview")}>{busy ? labels[current!.status] : current?.canRetry ? "重试通知" : "通知主责"}</button>}
      <TaskFieldFeedback id={messageId} message={dialog ? "" : message} kind={error || current?.canRetry ? "error" : "info"} inputRef={noticeAnchor} />
    </span>
    <div className="assignment-notice-line">
      {!!status?.history.length && <button type="button" ref={trigger} className="assignment-notice-history" aria-label="派发通知更多操作" aria-expanded={open} disabled={disabled} onClick={() => setOpen(value => !value)} title="派发通知记录与操作">•••</button>}
    </div>
    <div ref={menu} className="assignment-history-popover" popover="manual" data-dialog-popup aria-hidden={!open} inert={!open}>
      <button type="button" disabled={disabled || !!reason} onClick={() => show("preview")}>再次通知</button>
      <button type="button" onClick={() => show("history")}>发送记录</button>
    </div>
    {dialog && taskId && <AssignmentNotificationDialog taskId={taskId} initialPage={dialog} onClose={() => setDialog(undefined)} />}
  </div>;
}
