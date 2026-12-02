import { createPortal } from "react-dom";
import { Dialog } from "../../shared/Dialog.js";

/** M05 未保存确认：关闭表单、切换模板或离开页面时复用。 */
export function UnsavedDialog({ message, onResume, onDiscard }: {
  message?: string;
  onResume: () => void;
  onDiscard: () => void;
}) {
  return createPortal(<Dialog id="asset-unsaved" titleId="asset-unsaved-title" descriptionId="asset-unsaved-copy"
    className="asset-confirm" backdropClassName="asset-confirm-backdrop" onClose={onResume}>
    <div className="asset-confirm-head">
      <span className="asset-confirm-icon" aria-hidden="true">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
          <path d="M12 9v4M12 17h.01" /><path d="M10.3 3.9 2.6 17a2 2 0 0 0 1.7 3h15.4a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z" />
        </svg>
      </span>
      <div><h2 id="asset-unsaved-title">未保存的修改</h2><p id="asset-unsaved-copy">{message ?? "当前表单有未保存的改动，离开后这些内容会丢失。"}</p></div>
    </div>
    <div className="asset-confirm-foot">
      <button className="btn primary" type="button" onClick={onResume}>继续编辑</button>
      <button className="btn" type="button" onClick={onDiscard}>放弃修改</button>
    </div>
  </Dialog>, document.body);
}
