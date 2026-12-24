import { createPortal } from "react-dom";
import { Dialog } from "../../shared/Dialog.js";

export function DeleteConfirmDialog({ count, busy, onClose, onConfirm }: {
  count: number;
  busy: boolean;
  onClose: () => void;
  onConfirm: () => void;
}) {
  return createPortal(<Dialog id="asset-delete-confirm" titleId="asset-delete-confirm-title" descriptionId="asset-delete-copy"
    className="asset-confirm" backdropClassName="asset-confirm-backdrop" onClose={busy ? () => undefined : onClose}>
    <div className="asset-confirm-head">
      <span className="asset-confirm-icon" aria-hidden="true">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          <path d="M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7" />
        </svg>
      </span>
      <div><h2 id="asset-delete-confirm-title">删除选中的 {count} 件资产？</h2>
        <p id="asset-delete-copy">设备资料和借还记录将一并删除，删除后无法恢复。</p>
      </div>
    </div>
    <footer className="asset-confirm-foot">
      <button type="button" className="btn" disabled={busy} onClick={onClose}>取消</button>
      <button type="button" className="btn danger" disabled={busy} onClick={onConfirm}>{busy ? "删除中…" : "确认删除"}</button>
    </footer>
  </Dialog>, document.body);
}
