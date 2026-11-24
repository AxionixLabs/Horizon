import { useAuth } from "../../app/auth.js";
import { useState } from "react";
import { createPortal } from "react-dom";
import type { WorkflowBoard } from "../../../src/release-testing/types.js";
import type { PageId } from "../../app/modules.js";
import type { BoardStore } from "./board-store.js";
import { TaskBoard } from "./TaskBoard.js";
import { useFeedback } from "../../shared/FeedbackProvider.js";
import { NewTaskDialog } from "./NewTaskDialog.js";
import { TaskDetail } from "./TaskDetail.js";
import { PlatformSettings } from "../settings/PlatformSettings.js";
import { PersonnelSettings } from "../settings/PersonnelSettings.js";
import { CompatibilitySettings } from "../settings/CompatibilitySettings.js";
import { GroupSettings } from "../settings/GroupSettings.js";
import type { PlatformAccount } from "../../app/account-types.js";

/** Retain views across navigation so drafts and card identity survive refreshes. */
export function TestingWorkspace({ board, view, store, newTaskOpen, closeNewTask }: { board: WorkflowBoard; view: PageId; store: BoardStore; newTaskOpen: boolean; closeNewTask: () => void }) {
  const feedback = useFeedback();
  const { permissions } = useAuth();
  const [selectedId, setSelectedId] = useState("");
  const [detailId, setDetailId] = useState(() => { const id = new URLSearchParams(location.search).get("task"); return board.candidates.some(task => task.id === id) ? id! : ""; });
  const [focusedTarget, setFocusedTarget] = useState("");
  const [accounts, setAccounts] = useState<PlatformAccount[]>();
  return <><div className="platform-workbench">
    <div className="react-task-board" hidden={view !== "tasks"}><TaskBoard board={board} store={store} selectedId={selectedId} openTask={(id, targetId) => { setSelectedId(id); setDetailId(id); setFocusedTarget(targetId ?? ""); }} notify={feedback.notify} /></div>
    {permissions.includes("settings:read") && <section id="settings-workspace" className="settings-workspace" hidden={view !== "settings"}><PlatformSettings board={board} store={store} active={view === "settings"} /><CompatibilitySettings board={board} store={store} active={view === "settings"} /><PersonnelSettings board={board} store={store} active={view === "settings"} accounts={accounts} onAccountCreated={account => setAccounts(current => [...(current ?? []), account])} /><GroupSettings accounts={accounts} onAccountsChange={setAccounts} /></section>}
  </div>{newTaskOpen && <NewTaskDialog board={board} store={store} onCreated={setSelectedId} onClose={closeNewTask} />}{detailId && createPortal(<div className="platform-overlays"><TaskDetail board={board} store={store} taskId={detailId} focusedTarget={focusedTarget} onClose={() => { setDetailId(""); setFocusedTarget(""); }} /></div>, document.body)}</>;
}
