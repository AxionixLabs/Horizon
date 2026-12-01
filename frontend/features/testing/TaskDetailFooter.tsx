import { useEffect, useState, type ReactNode } from "react";
import robotAvatar from "../../assets/task-robot.png";
import { TaskDetailFeedback, type DetailFeedbackKind } from "./TaskDetailFeedback.js";
import "./task-save-attention.css";

export function TaskDetailFooter({ message, kind, sequence, busy, saving, dirty, canSave, canNotify, progressAction, progressHint, onSave, onNotify }: {
  message: string;
  kind: DetailFeedbackKind;
  sequence: number;
  busy: boolean;
  saving: boolean;
  dirty: boolean;
  canSave: boolean;
  canNotify: boolean;
  progressAction: ReactNode;
  progressHint?: string;
  onSave: () => void;
  onNotify: () => void;
}) {
  const [hintSource, setHintSource] = useState<"advance" | "notify">();
  const hint = hintSource === "advance" ? progressHint : hintSource === "notify" && dirty ? "保存修改后预览通知" : "";
  useEffect(() => { setHintSource(undefined); }, [message]);
  return <footer className="detail-footer"
    onMouseLeave={event => { if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setHintSource(undefined); }}
    onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setHintSource(undefined); }}>
    <TaskDetailFeedback key={`${sequence}:${!busy && hint || ""}:${message}`} message={busy ? message : hint || message} kind={!busy && hint ? "info" : kind} />
    <div className="detail-footer-actions">
      <span className="detail-notify-slot" inert={busy}>{canNotify && <button className="detail-button" id="preview-task-notification" type="button" disabled={busy && !saving}
        onMouseEnter={() => setHintSource("notify")} onFocus={() => setHintSource("notify")}
        onClick={() => { setHintSource(undefined); onNotify(); }}><img className="detail-notify-logo" src={robotAvatar} alt="" aria-hidden="true" width={18} height={18} draggable={false} /><span>预览通知</span></button>}</span>
      <button className={`detail-button${dirty && canSave && (!busy || saving) ? " save-needs-attention" : ""}`} id="save-state" type="button" disabled={!canSave || busy || !dirty} aria-busy={saving} onFocus={() => setHintSource(undefined)} onClick={onSave}>
        {saving && <span className="detail-save-spinner" aria-hidden="true" />}<span>保存</span>
      </button>
      <div className="detail-advance-slot" inert={busy} tabIndex={progressHint ? 0 : undefined} aria-label={progressHint ? `推进说明：${progressHint}` : undefined}
        onMouseEnter={() => setHintSource("advance")} onPointerDown={() => setHintSource("advance")}
        onFocus={() => setHintSource("advance")}>{progressAction}</div>
    </div>
  </footer>;
}
