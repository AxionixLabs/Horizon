import type { ReactNode } from "react";
import robotAvatar from "../../assets/task-robot.png";
import { TaskDetailFeedback, type DetailFeedbackKind } from "./TaskDetailFeedback.js";
import "./task-save-attention.css";

export function TaskDetailFooter({ message, kind, sequence, busy, saving, dirty, canSave, canNotify, progressAction, onSave, onNotify }: {
  message: string;
  kind: DetailFeedbackKind;
  sequence: number;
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
    <TaskDetailFeedback key={`${sequence}:${message}`} message={message} kind={kind} />
    <div className="detail-footer-actions">
      <span className="detail-notify-slot" inert={busy}>{canNotify && <button className="detail-button" id="preview-task-notification" type="button" disabled={busy && !saving}
        onClick={onNotify}><img className="detail-notify-logo" src={robotAvatar} alt="" aria-hidden="true" width={18} height={18} draggable={false} /><span>预览通知</span></button>}</span>
      <button className={`detail-button${dirty && canSave && (!busy || saving) ? " save-needs-attention" : ""}`} id="save-state" type="button" disabled={!canSave || busy || !dirty} aria-busy={saving} onClick={onSave}>
        {saving && <span className="detail-save-spinner" aria-hidden="true" />}<span>保存</span>
      </button>
      <div className="detail-advance-slot" inert={busy}>{progressAction}</div>
    </div>
  </footer>;
}
