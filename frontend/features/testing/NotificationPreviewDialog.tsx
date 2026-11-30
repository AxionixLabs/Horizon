import type { ReactNode } from "react";
import { createPortal } from "react-dom";
import { Dialog } from "../../shared/Dialog.js";
import { Icon } from "../../shared/Icon.js";
import "./task-notification.css";

const pages = [{ id: "preview", label: "通知预览" }, { id: "history", label: "最近通知" }] as const;
type Page = typeof pages[number]["id"];

/** Shared confirmation surface for progress notifications and owner assignments. */
export function NotificationPreviewDialog({ title, destination, page, onPage, busy, onClose, canSend, received,
  sendDisabled, sendLabel, sending, onSend, error, status, history, children, compact = false }: {
  title: string; destination?: string; page: Page; onPage: (page: Page) => void; busy: boolean; onClose: () => void;
  canSend: boolean; received: boolean; sendDisabled: boolean; sendLabel: string; sending: boolean; onSend: () => void;
  error: string; status?: string; history: ReactNode; children: ReactNode; compact?: boolean;
}) {
  return createPortal(<Dialog id="task-notification-dialog" titleId="task-notification-title" className={`task-notification-dialog${compact ? " task-notification-dialog-compact" : ""}`} backdropClassName="task-notification-backdrop" onClose={() => { if (!busy) onClose(); }}>
    <header className="task-notification-header"><div><h2 id="task-notification-title">{title}</h2><span>{destination ?? "钉钉通知"}</span></div><button type="button" className="task-notification-close" aria-label="关闭通知预览" disabled={busy} onClick={onClose}><Icon name="close" /></button></header>
    <div className="task-notification-nav" role="tablist" aria-label="任务通知导航">{pages.map((item, index) => <button type="button" key={item.id} id={`task-notification-tab-${item.id}`} role="tab" aria-selected={page === item.id} aria-controls={`task-notification-page-${item.id}`} tabIndex={page === item.id ? 0 : -1} onClick={() => onPage(item.id)} onKeyDown={event => {
      if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
      event.preventDefault();
      const next = event.key === "Home" ? 0 : event.key === "End" ? pages.length - 1 : (index + (event.key === "ArrowRight" ? 1 : -1) + pages.length) % pages.length;
      onPage(pages[next]!.id);
      document.getElementById(`task-notification-tab-${pages[next]!.id}`)?.focus({ preventScroll: true });
    }}>{item.label}</button>)}</div>
    <div id="task-notification-page-preview" className="task-notification-body" role="tabpanel" aria-labelledby="task-notification-tab-preview" hidden={page !== "preview"} aria-busy={busy}>{children}</div>
    <section id="task-notification-page-history" className="task-notification-history-page" role="tabpanel" aria-labelledby="task-notification-tab-history" hidden={page !== "history"} aria-busy={busy}>{history}</section>
    <footer className="task-notification-footer"><p role="status" data-error={!!error} title={error || status}><span>{error || status}</span></p><div><button type="button" className="btn" disabled={busy} onClick={onClose}>{!canSend || page === "history" || received ? "关闭" : "暂不发送"}</button>{page === "history" ? <button type="button" className="btn primary" onClick={() => onPage("preview")}>返回预览</button> : <button type="button" className="btn primary" disabled={sendDisabled} aria-busy={sending} onClick={onSend}>{sendLabel}</button>}</div></footer>
  </Dialog>, document.body);
}
