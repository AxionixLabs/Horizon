import { useEffect, useRef } from "react";
import { FileInput } from "./FileInput.js";
import "./file-picker.css";

interface Props {
  id: string;
  summaryId: string;
  ariaLabel: string;
  files: readonly File[];
  accept: string;
  multiple?: boolean;
  disabled?: boolean;
  emptyLabel?: string;
  onChange: (files: File[]) => void;
}

function selectionLabel(files: readonly File[], emptyLabel: string) {
  if (!files.length) return emptyLabel;
  return files.length === 1 ? files[0]!.name : `已选择 ${files.length} 个附件`;
}

export function FilePicker({ id, summaryId, ariaLabel, files, accept, multiple = true, disabled = false, emptyLabel = "选择附件", onChange }: Props) {
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    // Upload success and an explicit clear both empty the controlled selection.
    // Keep the native input in sync so the same file can be selected again.
    if (!files.length && inputRef.current) inputRef.current.value = "";
  }, [files.length]);
  const hasFiles = files.length > 0;
  const label = selectionLabel(files, emptyLabel);
  return <div className="file-picker detail-file" data-file-picker data-file-picker-state={hasFiles ? "selected" : "empty"}>
    <label className="file-picker-main" htmlFor={id}>
      <span className="file-picker-glyph" aria-hidden="true" />
      <span id={summaryId} data-file-picker-name title={label}>{label}</span>
    </label>
    {hasFiles && <button className="file-picker-clear" type="button" data-file-picker-clear aria-label="清空已选附件" disabled={disabled} onClick={() => onChange([])}>清空</button>}
    <FileInput inputRef={inputRef} id={id} className="file-picker-input" ariaLabel={ariaLabel} accept={accept} multiple={multiple} disabled={disabled} onFiles={onChange} />
  </div>;
}
