import type { ReactNode } from "react";

export function TaskDetailFooter({ message, error, busy, dirty, canSave, canNotify, canDelete, progressAction, onSave, onNotify, onDelete }: {
  message: string;
  error: boolean;
  busy: boolean;
  dirty: boolean;
  canSave: boolean;
  canNotify: boolean;
  canDelete: boolean;
  progressAction?: ReactNode;
  onSave: () => void;
  onNotify: () => void;
  onDelete: () => void;
}) {
  return <footer className="detail-footer">
    <p className="detail-feedback" id="detail-feedback" data-kind={error ? "error" : ""} role="status" aria-live="polite" title={message}>{message}</p>
    <div className="detail-footer-actions">
      <div className="detail-notify-slot">{canNotify && <button className="detail-button" id="preview-task-notification" type="button" disabled={busy} onClick={onNotify}>{dirty ? "保存并预览通知" : "预览通知"}</button>}</div>
      {canDelete && <button className="detail-button detail-delete" type="button" disabled={busy} onClick={onDelete}>删除任务</button>}
      <div className="detail-advance-slot">{progressAction}</div>
      <button className="detail-button primary" id="save-state" type="button" disabled={!canSave || busy || !dirty} onClick={onSave}>保存</button>
    </div>
  </footer>;
}
