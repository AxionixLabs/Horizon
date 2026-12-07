import { createPortal } from "react-dom";
import { Dialog } from "../../shared/Dialog.js";

export function DeleteConfirmDialog({ count, busy, onClose, onConfirm }: {
  count: number;
  busy: boolean;
  onClose: () => void;
  onConfirm: () => void;
}) {
  return createPortal(<Dialog id="asset-delete-confirm" titleId="asset-delete-confirm-title"
    className="asset-modal asset-modal-narrow" backdropClassName="asset-backdrop" onClose={busy ? () => undefined : onClose}>
    <div className="asset-form">
      <header className="asset-modal-head">
        <div><h2 id="asset-delete-confirm-title">确认删除资产</h2><p>删除后将从资产列表中移除，无法恢复。</p></div>
      </header>
      <div className="asset-modal-body"><p className="asset-delete-message">确定删除已勾选的 {count} 条资产吗？</p></div>
      <footer className="asset-modal-foot">
        <button type="button" className="btn" disabled={busy} onClick={onClose}>取消</button>
        <button type="button" className="btn danger" disabled={busy} onClick={onConfirm}>{busy ? "删除中…" : "确认删除"}</button>
      </footer>
    </div>
  </Dialog>, document.body);
}
