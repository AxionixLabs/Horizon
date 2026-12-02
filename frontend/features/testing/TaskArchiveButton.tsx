import { useId, useRef } from "react";
import { taskSignal } from "../../../src/release-testing/task-catalog.js";
import type { ReleaseCandidate } from "../../../src/release-testing/types.js";
import { TaskFieldFeedback } from "./TaskDetailFeedback.js";
import "./task-archive-button.css";

export function TaskArchiveButton({ task, onArchive, busy, layout }: {
  task: ReleaseCandidate; onArchive: (id: string) => void; busy: boolean; layout: "card" | "list";
}) {
  const hintId = useId(), trigger = useRef<HTMLButtonElement>(null);
  const label = task.archivedAt ? "恢复" : "归档";
  const reason = task.archivedAt || taskSignal(task).completed ? "" : task.linkedTargets.length
    ? "全部平台上线后可归档" : "先配置适配平台，全部平台上线后可归档";
  const accessibleLabel = layout === "card" ? `${label}任务：${task.title}` : label;
  return <>
    <button ref={trigger} type="button" className={`task-archive-button ${layout === "card" ? "task-archive-action" : "task-list-archive"}`}
      disabled={busy} aria-disabled={Boolean(reason) || busy || undefined} aria-describedby={reason ? hintId : undefined}
      aria-label={accessibleLabel} title={reason || `${label}任务`}
      onClick={() => { if (!reason && !busy) onArchive(task.id); }}>
      <svg viewBox="0 0 24 24" aria-hidden="true">
        {task.archivedAt
          ? <path d="M12 15V3m0 0-4 4m4-4 4 4M5 20h14" />
          : <path d="M5 8h14v12H5zM3 8h18M8 8l1.5-3h5L16 8" />}
      </svg>
    </button>
    {reason && <TaskFieldFeedback id={hintId} message={reason} inputRef={trigger} kind="info" />}
  </>;
}
