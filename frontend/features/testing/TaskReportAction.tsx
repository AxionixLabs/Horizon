import { Icon } from "../../shared/Icon.js";

export interface ReportEntryState {
  available: boolean;
  actionable: boolean;
}

/** Overview controls share the platform entry's fixed-size print button. */
export function TaskReportAction({ id, label, disabled, busy = false, actionable = false, title, onClick }: {
  id: string;
  label: string;
  disabled: boolean;
  busy?: boolean;
  actionable?: boolean;
  title?: string;
  onClick: () => void;
}) {
  return <button id={id} className={`task-report-entry${actionable ? " is-actionable" : ""}`} type="button"
    disabled={disabled} aria-busy={busy} title={title} onClick={onClick}>
    <span className="task-report-print" aria-hidden="true"><Icon name="report" /></span>
    <span className="task-report-entry-label">{label}</span>
  </button>;
}
