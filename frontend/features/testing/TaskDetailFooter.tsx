import type { ReactNode } from "react";

export function TaskDetailFooter({ message, error, busy, dirty, canSave, canNotify, canDelete, saveLabel, progressAction, onSave, onNotify, onDelete }: {
  message: string;
  error: boolean;
  busy: boolean;
  dirty: boolean;
  canSave: boolean;
  canNotify: boolean;
  canDelete: boolean;
  saveLabel: string;
  progressAction?: ReactNode;
  onSave: () => void;
  onNotify: () => void;
  onDelete: () => void;
}) {
  return <footer className="detail-footer">
    <p className="detail-feedback" id="detail-feedback" data-kind={error ? "error" : ""} role="status" aria-live="polite" title={message}>{message}</p>
    <div className="detail-footer-actions">
      {canNotify && <button className="detail-button" id="preview-task-notification" type="button" disabled={busy} onClick={onNotify}>{dirty ? "保存并预览通知" : "预览通知"}</button>}
      {canDelete && <button className="detail-button detail-delete" type="button" disabled={busy} onClick={onDelete}>删除任务</button>}
      {progressAction}
      <button className="detail-button primary" id="save-state" type="button" disabled={!canSave || busy || !dirty} onClick={onSave}>{saveLabel}</button>
    </div>
  </footer>;
}
