import { useRef, useState, type ReactNode } from "react";
import "./settings-section.css";
import { platformStorageKey } from "../../../src/branding.js";

/** Shared settings disclosure. Keep its body mounted so navigation and folding
 * preserve drafts; callers use `open` to dismiss any top-layer controls. */
export function SettingsSection({ id, title, description, className, actions, children }: {
  id: string; title: string; description: string; className?: string; actions?: (expand: () => void) => ReactNode; children: (open: boolean) => ReactNode;
}) {
  const storageKey = platformStorageKey(`settings.section.v2.${id}`);
  const [open, setOpen] = useState(() => {
    try { return localStorage.getItem(storageKey) === "expanded"; } catch { return false; }
  });
  const heading = useRef<HTMLElement>(null), body = useRef<HTMLDivElement>(null);
  return <details className={`panel settings-section ${className ?? ""}`} id={`settings-${id}`} data-settings-section={id} open={open} onToggle={event => {
    const next = event.currentTarget.open;
    if (!next && body.current?.contains(document.activeElement)) heading.current?.focus({ preventScroll: true });
    setOpen(next);
    try { localStorage.setItem(storageKey, next ? "expanded" : "collapsed"); } catch { /* Private browsing may deny storage. */ }
  }}>
    <summary ref={heading} className="settings-section-head" aria-controls={`settings-${id}-body`}>
      <div className="settings-section-copy"><h2 id={`settings-${id}-title`}>{title}</h2><p>{description}</p></div>
      <div className="settings-section-head-tools">{actions?.(() => setOpen(true))}<span className="settings-section-action" aria-hidden="true"><span className="settings-section-expand">展开</span><span className="settings-section-collapse">收起</span><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="m6 9 6 6 6-6" /></svg></span></div>
    </summary>
    <div ref={body} className="settings-section-body" id={`settings-${id}-body`} role="region" aria-labelledby={`settings-${id}-title`}>{children(open)}</div>
  </details>;
}
