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
  const bell = useRef<HTMLSpanElement>(null), signal = useRef<HTMLSpanElement>(null), announced = useRef<string | undefined>(undefined);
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
  const unavailable = disabled || !!reason || !!error;
  const sent = current?.status === "sent", failed = !!current?.canRetry || !!error;
  const attention = !unavailable && current?.status === "ready";
  useEffect(() => {
    if (!attention || !current || announced.current === current.intentId) return;
    announced.current = current.intentId;
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
    if (reducedMotion.matches) return;
    const animations = [bell.current?.animate([
      { transform: "rotate(0deg)", offset: 0 }, { transform: "rotate(-28deg)", offset: .08 },
      { transform: "rotate(24deg)", offset: .18 }, { transform: "rotate(-18deg)", offset: .28 },
      { transform: "rotate(12deg)", offset: .38 }, { transform: "rotate(-5deg)", offset: .48 },
      { transform: "rotate(0deg)", offset: .58 }, { transform: "rotate(0deg)", offset: 1 },
    ], { duration: 1500, iterations: 2, easing: "ease-in-out" }), signal.current?.animate([
      { transform: "scale(.65)", opacity: 0 }, { transform: "scale(.85)", opacity: .65, offset: .2 },
      { transform: "scale(1.15)", opacity: 0, offset: .65 }, { transform: "scale(1.15)", opacity: 0 },
    ], { duration: 1500, iterations: 2, easing: "ease-out" })];
    const stop = () => animations.forEach(animation => animation?.cancel());
    reducedMotion.addEventListener("change", stop);
    return () => { stop(); reducedMotion.removeEventListener("change", stop); };
  }, [attention, current?.intentId]);
  const show = (page: "preview" | "history") => { setOpen(false); setDialog(page); };
  return <div className="assignment-owner-field" ref={root} data-has-history={!!status?.history.length}>
    {children}
    <span ref={noticeAnchor} className="assignment-notify-anchor" tabIndex={unavailable ? 0 : undefined} aria-label={message}>
      <button type="button" className="assignment-notify-action" disabled={unavailable} data-state={busy ? "busy" : sent ? "sent" : failed ? "failed" : attention ? "ready" : "idle"}
        aria-label={busy ? labels[current!.status] : sent ? "已通知，查看发送记录" : current?.canRetry ? "重试通知" : "通知主责"}
        aria-describedby={messageId} aria-busy={busy} onClick={() => show(sent || current?.canRetry ? "history" : "preview")}>
        <span ref={signal} className="assignment-notify-signal" aria-hidden="true" />
        <span ref={bell} className="assignment-notify-glyph" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
          {sent ? <><circle cx="12" cy="12" r="8.5" /><path d="m8 12 2.5 2.5 5.5-5" /></> : busy ? <path d="M12 3a9 9 0 1 1-9 9" /> : <><path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4" /></>}
        </svg></span>
        {(attention || failed) && <span className="assignment-notify-marker" aria-hidden="true">{failed && <svg viewBox="0 0 8 8" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round"><path d="M4 1.5v2.75M4 6h0" /></svg>}</span>}
      </button>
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
