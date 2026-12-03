import { useRef } from "react";
import { Icon } from "../../shared/Icon.js";

export interface ReportEntryState {
  available: boolean;
  actionable: boolean;
}

/** Overview controls share the platform entry's fixed-size print button. */
export function TaskReportAction({ id, label, disabled, busy = false, actionable = false, warning, title, onClick }: {
  id: string;
  label: string;
  disabled: boolean;
  busy?: boolean;
  actionable?: boolean;
  warning?: string;
  title?: string;
  onClick: () => void;
}) {
  const buttonRef = useRef<HTMLButtonElement>(null);
  return <button id={id} ref={buttonRef} className={`task-report-entry${warning ? " is-warning" : actionable ? " is-actionable" : ""}`} type="button"
    disabled={disabled} aria-busy={busy} aria-label={warning ? `${label}有修改待更新` : undefined} title={warning ? "有修改待更新" : title} onClick={onClick}>
    <span className="task-report-print" aria-hidden="true"><Icon name="report" /></span>
    <span className="task-report-entry-label">{label}</span>
  </button>;
}
