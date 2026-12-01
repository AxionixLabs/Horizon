import type { RefObject } from "react";

export interface TaskTitleEditorProps {
  value: string;
  canEdit: boolean;
  disabled: boolean;
  invalid: boolean;
  inputRef: RefObject<HTMLTextAreaElement | null>;
  onChange: (value: string) => void;
}

export function TaskTitleEditor({ value, canEdit, disabled, invalid, inputRef, onChange }: TaskTitleEditorProps) {
  return <div className="detail-title-field">
    <h2 id="evidence-title" title={value} className={canEdit ? "detail-title-sr" : undefined}>{value.trim() || "任务详情"}</h2>
    {canEdit && <textarea ref={inputRef} id="task-title" aria-label="任务名称" title="点击修改任务名称，修改后点击底部保存" value={value} rows={2} disabled={disabled} required
      aria-invalid={invalid || undefined} aria-describedby={invalid ? "task-title-error" : undefined}
      onChange={event => onChange(event.target.value.replace(/[\r\n]+/g, " "))}
      onBlur={event => { event.currentTarget.scrollTop = 0; }}
      onKeyDown={event => { if (event.key === "Enter" && !event.nativeEvent.isComposing) { event.preventDefault(); event.currentTarget.blur(); } }} />}
    {invalid && <p id="task-title-error" className="detail-title-error" role="alert">任务名称不能为空</p>}
  </div>;
}
