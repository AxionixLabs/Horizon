import { useEffect, useId, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { useAnchoredPopover } from "../../shared/useAnchoredPopover.js";
import "./task-detail-feedback.css";

export type DetailFeedbackKind = "info" | "success" | "warning" | "error" | "busy";

function FeedbackIcon({ kind }: { kind: DetailFeedbackKind }) {
  return <svg className={`task-feedback-icon${kind === "busy" ? " is-busy" : ""}`} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
    {kind === "busy" ? <path d="M10 3a7 7 0 1 1-7 7" /> : <><circle cx="10" cy="10" r="7.5" />{kind === "success" ? <path d="m6.5 10 2.5 2.5 4.5-5" /> : <path d="M10 6v5m0 2v1" />}</>}
  </svg>;
}

/** Operation receipts float above the actions; they never resize the form. */
export function TaskDetailFeedback({ message, kind = "info" }: { message: string; kind?: DetailFeedbackKind }) {
  const visibleMessage = kind === "success" ? "" : message;
  const popupId = useId();
  const root = useRef<HTMLDivElement>(null), trigger = useRef<HTMLButtonElement>(null), popup = useRef<HTMLDivElement>(null);
  const copy = useRef<HTMLParagraphElement>(null);
  const [open, setOpen] = useState(false), [truncated, setTruncated] = useState(false);
  const [dismissed, setDismissed] = useState(false), [paused, setPaused] = useState(false);
  const close = (restore = false) => { setOpen(false); if (restore) trigger.current?.focus(); };
  useAnchoredPopover(open, root, trigger, popup, close, { minWidth: 360, maxHeight: 280 });
  useLayoutEffect(() => {
    const node = copy.current;
    if (!node) return;
    const measure = () => setTruncated(node.scrollWidth > node.clientWidth + 1 || node.scrollHeight > node.clientHeight + 1);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  useLayoutEffect(() => { if (open) popup.current?.focus({ preventScroll: true }); }, [open]);
  useEffect(() => {
    if (!visibleMessage || kind === "busy" || paused || open) return;
    const duration = kind === "error" ? 4000 : 2600;
    const timer = setTimeout(() => setDismissed(true), duration);
    return () => clearTimeout(timer);
  }, [visibleMessage, kind, paused, open]);
  return <div ref={root} className="task-operation-feedback" data-kind={kind} hidden={!visibleMessage || dismissed}
    onMouseEnter={() => setPaused(true)} onMouseLeave={() => setPaused(false)} onFocus={() => setPaused(true)} onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setPaused(false); }}>
    <FeedbackIcon kind={kind} />
    <p ref={copy} className="task-feedback-copy" id="detail-feedback" data-kind={kind} role="status" aria-live="polite" aria-atomic="true">{visibleMessage}</p>
    <button ref={trigger} type="button" className="task-feedback-icon-button" style={{ visibility: truncated ? "visible" : "hidden" }}
      aria-label="展开操作反馈" aria-expanded={open} aria-controls={popupId} tabIndex={truncated ? 0 : -1} onClick={() => setOpen(value => !value)}>···</button>
    <button type="button" className="task-feedback-icon-button" aria-label="关闭操作反馈" onClick={() => { close(); setDismissed(true); }}>×</button>
    <div ref={popup} id={popupId} className="task-feedback-popover" popover="manual" data-dialog-popup role="region" aria-label="操作反馈详情" aria-hidden={!open} inert={!open} tabIndex={-1}>
      <div className="task-feedback-popover-head"><span>操作反馈</span><button className="task-feedback-icon-button" type="button" aria-label="收起操作反馈" onClick={() => close(true)}>×</button></div>
      <p>{visibleMessage}</p>
    </div>
  </div>;
}

/** Persistent restrictions reuse the update metadata slot, with details on demand. */
export function TaskStatusNotice({ message, label, context, kind = "info", onReload }: {
  message: string; label: string; context?: string; kind?: DetailFeedbackKind; onReload?: () => void;
}) {
  const popupId = useId();
  const root = useRef<HTMLDivElement>(null), trigger = useRef<HTMLButtonElement>(null), popup = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const close = (restore = false) => { setOpen(false); if (restore) trigger.current?.focus(); };
  useAnchoredPopover(open, root, trigger, popup, close, { minWidth: 320, maxHeight: 240, align: "end" });
  useLayoutEffect(() => { setOpen(false); }, [message]);
  useLayoutEffect(() => { if (open) popup.current?.focus({ preventScroll: true }); }, [open]);
  return <div className="task-status-notice" ref={root} data-kind={kind} hidden={!message}>
    <button ref={trigger} type="button" className="task-status-trigger" aria-label={`任务状态：${label}`} aria-describedby="detail-task-status" aria-expanded={open} aria-controls={popupId} onClick={() => setOpen(value => !value)}>
      <FeedbackIcon kind={kind} /><span>{label}</span>
    </button>
    <span id="detail-task-status" className="task-feedback-sr" role="status" aria-live="polite">{message}</span>
    <div ref={popup} id={popupId} className="task-feedback-popover" popover="manual" data-dialog-popup role="region" aria-label="任务状态详情" aria-hidden={!open} inert={!open} tabIndex={-1}>
      <div className="task-feedback-popover-head"><span>{label}</span><button className="task-feedback-icon-button" type="button" aria-label="收起任务状态" onClick={() => close(true)}>×</button></div>
      <p>{message}</p>
      {context && <p className="task-status-context">{context}</p>}
      {onReload && <button type="button" className="detail-reload-link" onClick={() => { close(); onReload(); }}>载入最新</button>}
    </div>
  </div>;
}

/** Field help follows focus or hover in the top layer, including inside scrollers. */
export function TaskFieldFeedback({ id, message, inputRef, kind = "error" }: {
  id: string; message: string; inputRef: RefObject<HTMLElement | null>; kind?: DetailFeedbackKind;
}) {
  const root = useRef<HTMLSpanElement>(null), popup = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  useAnchoredPopover(open && !!message, root, inputRef, popup, () => setOpen(false), { minWidth: 240, maxWidth: 360, maxHeight: 100, minSpace: 100 });
  useLayoutEffect(() => {
    const input = inputRef.current;
    if (!input || !message) { setOpen(false); return; }
    const show = () => setOpen(true), hide = () => setOpen(false);
    const leave = () => { if (!input.contains(document.activeElement)) hide(); };
    if (input.contains(document.activeElement)) show();
    input.addEventListener("focusin", show); input.addEventListener("focusout", hide);
    input.addEventListener("pointerenter", show); input.addEventListener("pointerleave", leave);
    return () => {
      input.removeEventListener("focusin", show); input.removeEventListener("focusout", hide);
      input.removeEventListener("pointerenter", show); input.removeEventListener("pointerleave", leave);
    };
  }, [inputRef, message]);
  return <span ref={root} className="task-field-feedback-root">
    <span id={id} className="task-feedback-sr" role="status">{message}</span>
    <div ref={popup} className="task-field-feedback task-feedback-popover" data-kind={kind} popover="manual" data-dialog-popup role="tooltip" aria-hidden={!open || !message} inert={!open || !message}>
      <FeedbackIcon kind={kind} /><span>{message}</span>
    </div>
  </span>;
}
