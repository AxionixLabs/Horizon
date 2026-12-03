import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Dialog } from "./Dialog.js";
import { Icon } from "./Icon.js";
import "./feedback.css";

export interface FeedbackActions {
  notify: (message: string, error?: boolean) => void;
  confirm: (title: string, message: string, acceptLabel?: string) => Promise<boolean>;
}
interface Confirmation {
  id: number;
  title: string;
  message: string;
  acceptLabel: string;
  returnFocus: HTMLElement | null;
  resolve: (accepted: boolean) => void;
}
const FeedbackContext = createContext<FeedbackActions | null>(null);

export function useFeedback() {
  const value = useContext(FeedbackContext);
  if (!value) throw new Error("FeedbackProvider is required");
  return value;
}

export function FeedbackProvider({ children }: { children: ReactNode }) {
  const [notice, setNotice] = useState<{ id: number; message: string; error: boolean }>();
  const [confirmation, setConfirmation] = useState<Confirmation>();
  const requests = useRef<Confirmation[]>([]);
  const sequence = useRef(0);
  const active = useRef(true);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const cancel = useRef<HTMLButtonElement>(null);
  const notify = useCallback((message: string, error = false) => {
    // Successful operations should be reflected by the updated view itself.
    // Keep the global toast channel for actionable failures only.
    if (!active.current) return;
    if (error) setNotice({ id: ++sequence.current, message, error: true });
    else setNotice(undefined);
  }, []);
  const confirm = useCallback<FeedbackActions["confirm"]>((title, message, acceptLabel = "确认") => {
    if (!active.current) return Promise.resolve(false);
    return new Promise(resolve => {
      const request = { id: ++sequence.current, title, message, acceptLabel, resolve, returnFocus: document.activeElement instanceof HTMLElement ? document.activeElement : null };
      requests.current.push(request);
      if (requests.current.length === 1) setConfirmation(request);
    });
  }, []);
  const finish = useCallback((id: number, accepted: boolean) => {
    if (requests.current[0]?.id !== id) return;
    const request = requests.current.shift();
    if (!request) return;
    setConfirmation(requests.current[0]);
    request.resolve(accepted);
  }, []);
  useEffect(() => {
    active.current = true;
    return () => { active.current = false; requests.current.splice(0).forEach(request => request.resolve(false)); };
  }, []);
  useEffect(() => {
    if (!notice || hovered || focused || confirmation) return;
    const timer = window.setTimeout(() => setNotice(undefined), 4000);
    return () => window.clearTimeout(timer);
  }, [notice, hovered, focused, confirmation]);
  useEffect(() => {
    if (confirmation) { setHovered(false); setFocused(false); }
  }, [confirmation]);
  const actions = useMemo(() => ({ notify, confirm }), [notify, confirm]);
  return <FeedbackContext value={actions}>{children}{createPortal(<div className="platform-feedback" data-dialog-announcements>
    <div id="notice" className={`notice${notice ? " show" : ""}`} role={notice?.error ? "alert" : "status"} aria-live={notice?.error ? "assertive" : "polite"} aria-atomic="true" data-kind={notice?.error ? "error" : "success"} hidden={!notice || !!confirmation}
      onMouseEnter={() => setHovered(true)} onMouseLeave={() => setHovered(false)} onFocus={() => setFocused(true)} onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false); }}>
      <span className="notice-icon" aria-hidden="true" />
      <div className="notice-copy"><strong className="notice-title">{notice?.error ? "操作未完成" : "操作完成"}</strong><span className="notice-message">{notice?.message}</span></div>
      <button className="notice-close" type="button" aria-label="关闭提示" onClick={() => { setNotice(undefined); setHovered(false); setFocused(false); }}><Icon name="close" /></button>
    </div>
    {confirmation && <Dialog key={confirmation.id} id="confirm" className="confirm-dialog" backdropClassName="confirm-backdrop" titleId="confirm-title" descriptionId="confirm-message" initialFocus={cancel} returnFocus={confirmation.returnFocus} onClose={() => finish(confirmation.id, false)}>
      <div className="confirm-icon" aria-hidden="true">!</div><div className="confirm-copy"><span className="confirm-kicker">请确认操作</span><h2 id="confirm-title">{confirmation.title}</h2><p id="confirm-message">{confirmation.message}</p></div>
      <div className="confirm-actions"><button className="btn" type="button" id="confirm-cancel" ref={cancel} onClick={() => finish(confirmation.id, false)}>取消</button><button className="btn danger" type="button" id="confirm-accept" onClick={() => finish(confirmation.id, true)}>{confirmation.acceptLabel}</button></div>
    </Dialog>}
  </div>, document.body)}</FeedbackContext>;
}
