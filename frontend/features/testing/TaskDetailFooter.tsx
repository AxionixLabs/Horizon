import type { ReactNode } from "react";
import "./task-save-attention.css";

export function TaskDetailFooter({ message, error, platform, stage, busy, saving, dirty, canSave, canNotify, progressAction, onSave, onNotify }: {
  message: string;
  error: boolean;
  platform?: string;
  stage?: string;
  busy: boolean;
  saving: boolean;
  dirty: boolean;
  canSave: boolean;
  canNotify: boolean;
  progressAction: ReactNode;
  onSave: () => void;
  onNotify: () => void;
}) {
  return <footer className="detail-footer">
    <div className="detail-footer-context">
      <div className="detail-footer-context-row">
        <p className="detail-footer-platform" title={platform ? `${platform} · ${stage ?? ""}` : "未选择平台"}>
          <span>当前平台</span><strong>{platform ?? "未选择"}</strong>{stage && <span>· {stage}</span>}
        </p>
        {canNotify && <span className="detail-notify-slot" inert={busy}><button id="preview-task-notification" type="button" disabled={busy && !saving} onClick={onNotify}>{dirty ? "保存并预览通知" : "预览通知"}</button></span>}
      </div>
      <p className="detail-feedback" id="detail-feedback" data-kind={error ? "error" : ""} role="status" aria-live="polite" title={message}>{message}</p>
    </div>
    <div className="detail-footer-actions">
      <button className={`detail-button${dirty && canSave && (!busy || saving) ? " save-needs-attention" : ""}`} id="save-state" type="button" disabled={!canSave || busy || !dirty} aria-busy={saving} title={dirty ? "有未保存的修改" : "保存"} onClick={onSave}>
        {saving && <span className="detail-save-spinner" aria-hidden="true" />}<span>保存</span>
      </button>
      <div className="detail-advance-slot" inert={busy}>{progressAction}</div>
    </div>
  </footer>;
}
