import { useRef } from "react";
import { Icon } from "../../shared/Icon.js";
import { TaskFieldFeedback } from "./TaskDetailFeedback.js";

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
  const warningId = `${id}-warning`;
  return <><button id={id} ref={buttonRef} className={`task-report-entry${warning ? " is-warning" : actionable ? " is-actionable" : ""}`} type="button"
    disabled={disabled} aria-busy={busy} aria-describedby={warning ? warningId : undefined} title={warning ? undefined : title} onClick={onClick}>
    <span className="task-report-print" aria-hidden="true"><Icon name="report" /></span>
    <span className="task-report-entry-label">{label}{warning ? " · 需更新" : ""}</span>
  </button>
    {warning && <TaskFieldFeedback id={warningId} message={warning} inputRef={buttonRef} kind="warning" />}
  </>;
}
