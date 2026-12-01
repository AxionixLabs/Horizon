import { useLayoutEffect, useRef, type RefObject } from "react";

export interface TaskTitleEditorProps {
  value: string;
  canEdit: boolean;
  editing: boolean;
  invalid: boolean;
  inputRef: RefObject<HTMLInputElement | null>;
  onEdit: () => void;
  onCancel: () => void;
  onChange: (value: string) => void;
}

export function TaskTitleEditor({ value, canEdit, editing, invalid, inputRef, onEdit, onCancel, onChange }: TaskTitleEditorProps) {
  const editButton = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => { if (editing) inputRef.current?.focus({ preventScroll: true }); }, [editing, inputRef]);
  const cancel = () => { onCancel(); requestAnimationFrame(() => editButton.current?.focus({ preventScroll: true })); };
  return <div className="detail-title-field">
    <div className="detail-title-row">
      <h2 id="evidence-title" title={value} className={editing ? "detail-title-sr" : undefined}>{value.trim() || "任务详情"}</h2>
      {editing ? <>
        <input ref={inputRef} id="task-title" aria-label="任务名称" value={value} disabled={!canEdit} required
          aria-invalid={invalid || undefined} aria-describedby={invalid ? "task-title-error" : undefined} onChange={event => onChange(event.target.value)} />
        <button type="button" className="detail-title-action" disabled={!canEdit} onClick={cancel}>取消改名</button>
      </> : canEdit && <button ref={editButton} type="button" className="detail-title-action" aria-label="编辑任务名称" onClick={onEdit}>
        <svg viewBox="0 0 20 20" aria-hidden="true"><path d="m12 4 4 4M3 17l4-1L17 6a2.8 2.8 0 0 0-4-4L3 12v5Z" /></svg>编辑名称
      </button>}
    </div>
    {invalid && <p id="task-title-error" className="detail-title-error" role="alert">任务名称不能为空</p>}
  </div>;
}
