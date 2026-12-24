import { useRef, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import { ApiError } from "../../shared/api.js";
import { Dialog } from "../../shared/Dialog.js";
import { CategoryArt } from "./CategoryArt.js";
import { Icon } from "../../shared/Icon.js";
import { CATEGORY_LABELS, displayName, identifierOf, isOverdue, overdueDaysOf } from "./assets-model.js";
import { extendAsset, type AssetView } from "./phone-loan-api.js";

/** 延长组外借用的预计归还日期，原借用人和备注保持不变。 */
export function ExtendDialog({ device, onClose, onSaved, onRecheck }: {
  device: AssetView;
  onClose: () => void;
  onSaved: (message: string, saved?: AssetView) => void;
  onRecheck: (cause?: ApiError) => void;
}) {
  const [dueDate, setDueDate] = useState(device.dueDate ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [uncertain, setUncertain] = useState(false);
  const [conflict, setConflict] = useState("");
  const [fieldError, setFieldError] = useState("");
  const locked = useRef(false);
  const cancel = useRef<HTMLButtonElement>(null);
  const overdue = isOverdue(device);
  const days = overdueDaysOf(device);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (locked.current || busy || uncertain || conflict) return;
    if (!dueDate || dueDate <= (device.dueDate ?? "")) {
      setFieldError("延期日期必须晚于当前预计归还日期");
      return;
    }
    locked.current = true;
    setBusy(true);
    setError("");
    setFieldError("");
    try {
      const saved = await extendAsset(device.id, device.version, dueDate);
      onSaved("预计归还日期已延期", saved);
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

  return createPortal(<Dialog id="asset-extend" titleId="asset-extend-title" className="asset-modal" backdropClassName="asset-backdrop"
    initialFocus={cancel} onClose={() => { if (!busy) onClose(); }}>
    <form className="asset-form" onSubmit={event => void submit(event)}>
      <header className="asset-modal-head">
        <div>
          <h2 id="asset-extend-title">延期归还</h2>
          <p>只调整预计归还日期，使用人和备注保持不变。</p>
        </div>
        <button type="button" className="asset-icon-btn" aria-label="关闭" disabled={busy} onClick={() => { if (!busy) onClose(); }}><Icon name="close" /></button>
      </header>
      <div className="asset-modal-body">
        <div className="asset-context">
          <CategoryArt category={device.category} />
          <div><b>{displayName(device)}</b><span>{CATEGORY_LABELS[device.category]} · {identifierOf(device)}</span></div>
          <span className="asset-chip" data-tone={overdue ? "overdue" : "borrowed"}>{overdue ? `已超期 ${Math.max(1, days ?? 1)} 天` : "已借出"}</span>
        </div>
        <div className="asset-summary">
          <dl className="asset-kv">
            <dt>使用人</dt><dd>{device.userName || device.userId || "—"}</dd>
            <dt>当前预计归还</dt><dd>{device.dueDate || "—"}</dd>
          </dl>
        </div>
        <div className="asset-field full" style={{ marginTop: 18 }}>
          <label htmlFor="asset-extend-due">新的预计归还日期<span className="req">*</span></label>
          <input id="asset-extend-due" type="date" value={dueDate} min={device.dueDate} disabled={busy}
            aria-invalid={fieldError ? true : undefined} onChange={event => { setDueDate(event.target.value); setFieldError(""); }} />
          <p className="asset-hint">只能选择晚于当前日期的时间。</p>
          {fieldError && <p className="asset-field-error" role="alert">{fieldError}</p>}
        </div>
        {conflict && <p className="assets-status" role="alert" style={{ padding: "12px 0 0" }}>{conflict}</p>}
        {error && <p className="assets-status" role="alert" style={{ padding: "12px 0 0" }}>{error}</p>}
      </div>
      <footer className="asset-modal-foot">
        <button ref={cancel} type="button" className="btn" disabled={busy} onClick={onClose}>取消</button>
        {uncertain
          ? <button type="button" className="btn primary" onClick={() => onRecheck()}>刷新确认结果</button>
          : conflict
            ? <button type="button" className="btn primary" onClick={() => onRecheck()}>刷新台账</button>
            : <button type="submit" className="btn primary" disabled={busy} aria-busy={busy}>{busy ? "保存中…" : "确认延期"}</button>}
      </footer>
    </form>
  </Dialog>, document.body);
}
