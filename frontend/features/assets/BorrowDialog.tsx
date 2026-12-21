import { useRef, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import type { TestPersonnel } from "../../../src/release-testing/types.js";
import { ApiError } from "../../shared/api.js";
import { Dialog } from "../../shared/Dialog.js";
import { Icon } from "../../shared/Icon.js";
import { PersonSelect } from "../../shared/PersonSelect.js";
import { taskPersonnelOptions } from "../testing/task-personnel.js";
import { CATEGORY_LABELS, displayName, identifierOf } from "./assets-model.js";
import { borrowAsset, type AssetView, type BorrowMode } from "./phone-loan-api.js";
import { UnsavedDialog } from "./UnsavedDialog.js";

/** M03 登记借出：组内协调只登记使用人，组外借用另需预计归还日期。 */
export function BorrowDialog({ device, personnel, onClose, onSaved, onRecheck }: {
  device: AssetView;
  personnel?: TestPersonnel[];
  onClose: () => void;
  onSaved: (message: string) => void;
  onRecheck: (cause?: ApiError) => void;
}) {
  const [mode, setMode] = useState<BorrowMode>("external");
  const [userId, setUserId] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [uncertain, setUncertain] = useState(false);
  const [fieldError, setFieldError] = useState<{ user?: string; due?: string }>({});
  const [unsaved, setUnsaved] = useState(false);
  const [conflict, setConflict] = useState("");
  const locked = useRef(false);
  const firstMode = useRef<HTMLButtonElement>(null);
  const people = taskPersonnelOptions(personnel ?? [], [userId]);
  const dirty = mode !== "external" || Boolean(userId) || Boolean(dueDate) || Boolean(note);

  function attemptClose() {
    if (busy) return;
    if (dirty) { setUnsaved(true); return; }
    onClose();
  }

  function changeMode(next: BorrowMode) {
    setMode(next);
    setFieldError({});
    if (next === "internal") setDueDate("");
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (locked.current || busy || uncertain || conflict) return;
    const person = (personnel ?? []).find(item => item.enabled && item.id === userId);
    const next: { user?: string; due?: string } = {};
    if (!person) next.user = "请选择一名使用人";
    if (mode === "external" && !dueDate) next.due = "组外借用必须填写预计归还日期";
    setFieldError(next);
    if (!person || (mode === "external" && !dueDate)) return;
    locked.current = true;
    setBusy(true);
    setError("");
    try {
      await borrowAsset(device.id, device.version, {
        mode, userId: person.userId, dueDate: mode === "external" ? dueDate : undefined, note: note.trim() || undefined,
      });
      onSaved("已登记借出");
    } catch (cause) {
      if (cause instanceof ApiError && (cause.status === 404 || cause.status === 409)) {
        setConflict(cause.message);
        return;
      }
      if (cause instanceof ApiError && (cause.status === undefined || cause.status >= 500)) setUncertain(true);
      setError(cause instanceof Error ? cause.message : "操作未完成，请重试");
    } finally {
      locked.current = false;
      setBusy(false);
    }
  }

  return <>
    {createPortal(<Dialog id="asset-borrow" titleId="asset-borrow-title" className="asset-modal" backdropClassName="asset-backdrop"
      initialFocus={firstMode} onClose={attemptClose}>
      <form className="asset-form" onSubmit={event => void submit(event)}>
        <header className="asset-modal-head">
          <div>
            <h2 id="asset-borrow-title">登记借出</h2>
            <p>保存后设备变为「已借出」，并向资产管理群发送一条群消息、@ 使用人。</p>
          </div>
          <button type="button" className="asset-icon-btn" aria-label="关闭" disabled={busy} onClick={attemptClose}><Icon name="close" /></button>
        </header>
        <div className="asset-modal-body">
          <div className="asset-context">
            <span className="asset-context-icon" aria-hidden="true">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                <rect x="7" y="2" width="10" height="20" rx="2.4" /><path d="M11 18.5h2" />
              </svg>
            </span>
            <div><b>{displayName(device)}</b><span>{CATEGORY_LABELS[device.category]} · {identifierOf(device)}</span></div>
            <span className="asset-chip" data-tone="available">空闲</span>
          </div>
          <div className="asset-field" style={{ marginBottom: 16 }}>
            <label>借用方式</label>
            <div className="asset-segment" role="group" aria-label="借用方式">
              <button ref={firstMode} type="button" aria-pressed={mode === "internal"} disabled={busy} onClick={() => changeMode("internal")}>组内协调</button>
              <button type="button" aria-pressed={mode === "external"} disabled={busy} onClick={() => changeMode("external")}>组外借用</button>
            </div>
            <p className="asset-hint">{mode === "external"
              ? "组外借用需要预计归还日期，到期后按全局提醒频率催还。"
              : "组内协调只在组内流转，不设归还日期，不发生超期提醒。"}</p>
          </div>
          {!personnel && <p className="asset-hint" role="status" style={{ marginBottom: 12 }}>正在等待人员目录…</p>}
          <div className="asset-form-grid">
            <div className="asset-field full">
              <PersonSelect id="asset-borrow-user" label="使用人" required options={people} value={userId}
                disabled={busy || !personnel} placeholder="选择使用人" emptyMessage="人员目录暂无可选人员"
                onChange={setUserId} />
              {fieldError.user && <p className="asset-field-error" role="alert">{fieldError.user}</p>}
            </div>
            {mode === "external" && <div className="asset-field full">
              <label htmlFor="asset-borrow-due">预计归还日期<span className="req">*</span></label>
              <input id="asset-borrow-due" type="date" value={dueDate} disabled={busy}
                aria-invalid={fieldError.due ? true : undefined} onChange={event => setDueDate(event.target.value)} />
              <p className="asset-hint">按北京时间选择自然日，允许补录过去的日期。</p>
              {fieldError.due && <p className="asset-field-error" role="alert">{fieldError.due}</p>}
            </div>}
            <div className="asset-field full">
              <label htmlFor="asset-borrow-note">备注</label>
              <textarea id="asset-borrow-note" maxLength={1000} rows={2} value={note} disabled={busy}
                placeholder="选填，最多 1,000 字符" onChange={event => setNote(event.target.value)} />
              <span className="asset-counter">{note.length} / 1000</span>
            </div>
          </div>
          {conflict && <p className="assets-status" role="alert" style={{ padding: "12px 0 0" }}>{conflict}</p>}
          {error && <p className="assets-status" role="alert" style={{ padding: "12px 0 0" }}>{error}</p>}
        </div>
        <footer className="asset-modal-foot">
          <button type="button" className="btn" disabled={busy} onClick={attemptClose}>取消</button>
          {uncertain
            ? <button type="button" className="btn primary" onClick={() => onRecheck()}>刷新确认结果</button>
            : conflict
              ? <button type="button" className="btn primary" onClick={() => onRecheck()}>刷新台账</button>
              : <button type="submit" className="btn primary" disabled={busy || !personnel} aria-busy={busy}>{busy ? "保存中…" : "登记借出"}</button>}
        </footer>
      </form>
    </Dialog>, document.body)}
    {unsaved && <UnsavedDialog onResume={() => setUnsaved(false)} onDiscard={() => { setUnsaved(false); onClose(); }} />}
  </>;
}
