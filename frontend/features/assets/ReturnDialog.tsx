import { useRef, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import { ApiError } from "../../shared/api.js";
import { Dialog } from "../../shared/Dialog.js";
import { Icon } from "../../shared/Icon.js";
import { CATEGORY_LABELS, MODE_LABELS, displayName, identifierOf, isOverdue, overdueDaysOf } from "./assets-model.js";
import { returnAsset, type AssetView } from "./phone-loan-api.js";

/** M04 登记归还：确认后清空本次借用字段，不发送通知。 */
export function ReturnDialog({ device, onClose, onSaved, onRecheck }: {
  device: AssetView;
  onClose: () => void;
  onSaved: (message: string) => void;
  onRecheck: (cause?: ApiError) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [uncertain, setUncertain] = useState(false);
  const [conflict, setConflict] = useState("");
  const locked = useRef(false);
  const cancel = useRef<HTMLButtonElement>(null);
  const overdue = isOverdue(device);
  const days = overdueDaysOf(device);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (locked.current || busy || uncertain || conflict) return;
    locked.current = true;
    setBusy(true);
    setError("");
    try {
      await returnAsset(device.id, device.version);
      onSaved("已登记归还，设备恢复空闲");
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

  return createPortal(<Dialog id="asset-return" titleId="asset-return-title" className="asset-modal" backdropClassName="asset-backdrop"
    initialFocus={cancel} onClose={() => { if (!busy) onClose(); }}>
    <form className="asset-form" onSubmit={event => void submit(event)}>
      <header className="asset-modal-head">
        <div>
          <h2 id="asset-return-title">登记归还</h2>
          <p>确认后设备恢复空闲，并清空借用方式、使用人、日期与备注。</p>
        </div>
        <button type="button" className="asset-icon-btn" aria-label="关闭" disabled={busy} onClick={() => { if (!busy) onClose(); }}><Icon name="close" /></button>
      </header>
      <div className="asset-modal-body">
        <div className="asset-context">
          <span className="asset-context-icon" aria-hidden="true">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
              <rect x="7" y="2" width="10" height="20" rx="2.4" /><path d="M11 18.5h2" />
            </svg>
          </span>
          <div><b>{displayName(device)}</b><span>{CATEGORY_LABELS[device.category]} · {identifierOf(device)}</span></div>
          <span className="asset-chip" data-tone={overdue ? "overdue" : "borrowed"}>{overdue ? `已超期 ${Math.max(1, days ?? 1)} 天` : "已借出"}</span>
        </div>
        <div className="asset-summary">
          <dl className="asset-kv">
            <dt>借用方式</dt><dd>{device.borrowType ? MODE_LABELS[device.borrowType] : "—"}</dd>
            <dt>使用人</dt><dd>{device.userName || device.userId || "—"}</dd>
            {device.borrowType === "external" && <><dt>预计归还</dt><dd>{device.dueDate || "—"}</dd></>}
            <dt>备注</dt><dd>{device.note || <span className="assets-empty-text">未填写</span>}</dd>
          </dl>
        </div>
        <p className="asset-hint" style={{ marginTop: 14 }}>归还只清空本次借用信息；同一笔归还重复提交只记一次。</p>
        {conflict && <p className="assets-status" role="alert" style={{ padding: "12px 0 0" }}>{conflict}</p>}
        {error && <p className="assets-status" role="alert" style={{ padding: "12px 0 0" }}>{error}</p>}
      </div>
      <footer className="asset-modal-foot">
        <button ref={cancel} type="button" className="btn" disabled={busy} onClick={onClose}>取消</button>
        {uncertain
          ? <button type="button" className="btn primary" onClick={() => onRecheck()}>刷新确认结果</button>
          : conflict
            ? <button type="button" className="btn primary" onClick={() => onRecheck()}>刷新台账</button>
            : <button type="submit" className="btn primary" disabled={busy} aria-busy={busy}>{busy ? "保存中…" : "登记归还"}</button>}
      </footer>
    </form>
  </Dialog>, document.body);
}
