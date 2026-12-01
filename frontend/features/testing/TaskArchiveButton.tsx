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
  return <>
    <button ref={trigger} type="button" className={`task-archive-button ${layout === "card" ? "task-archive-action" : "task-list-archive"}`}
      disabled={busy} aria-disabled={Boolean(reason) || busy || undefined} aria-describedby={reason ? hintId : undefined}
      aria-label={layout === "card" ? `${label}任务：${task.title}` : undefined}
      onClick={() => { if (!reason && !busy) onArchive(task.id); }}>{label}</button>
    {reason && <TaskFieldFeedback id={hintId} message={reason} inputRef={trigger} kind="info" />}
  </>;
}
