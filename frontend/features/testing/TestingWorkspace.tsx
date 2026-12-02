import { useAuth } from "../../app/auth.js";
import { useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { TaskWorkspaceBoard } from "../../../src/release-testing/task-catalog.js";
import type { PageId } from "../../app/modules.js";
import type { BoardStore } from "./board-store.js";
import { TaskBoard } from "./TaskBoard.js";
import { useFeedback } from "../../shared/FeedbackProvider.js";
import { NewTaskDialog } from "./NewTaskDialog.js";
import { TaskDetailLoader } from "./TaskDetailLoader.js";
import { TaskSettingsDialog } from "./TaskSettingsDialog.js";
import { isTaskAdministrator } from "../../../src/release-testing/task-permissions.js";
import { requestJson } from "../../shared/api.js";
import { PlatformSettings } from "../settings/PlatformSettings.js";
import { PersonnelSettings } from "../settings/PersonnelSettings.js";
import { CompatibilitySettings } from "../settings/CompatibilitySettings.js";
import { TaskDefaultsSettings } from "../settings/TaskDefaultsSettings.js";
import { GalaxyLinksSettings } from "../settings/GalaxyLinksSettings.js";
import { AiCapabilitiesSettings } from "../settings/AiCapabilitiesSettings.js";

/** Retain views across navigation so drafts and card identity survive refreshes. */
export function TestingWorkspace({ board, view, store, linkedTaskId, consumeLinkedTask, newTaskOpen, closeNewTask }: { board: TaskWorkspaceBoard; view: PageId; store: BoardStore; linkedTaskId: string; consumeLinkedTask: () => void; newTaskOpen: boolean; closeNewTask: () => void }) {
  const feedback = useFeedback();
  const { permissions, user } = useAuth();
  const [selectedId, setSelectedId] = useState("");
  const [focusedTargetId, setFocusedTargetId] = useState("");
  const [settingsId, setSettingsId] = useState("");
  const [deletingId, setDeletingId] = useState("");
  const deleting = useRef(false);
  const [detailId, setDetailId] = useState(() => view === "tasks" ? linkedTaskId : "");
  useLayoutEffect(consumeLinkedTask, [consumeLinkedTask]);
  const openTask = (id: string, targetId = "") => { setSettingsId(""); setSelectedId(id); setFocusedTargetId(targetId); setDetailId(id); };
  const openSettings = (id: string) => { setDetailId(""); setFocusedTargetId(""); setSettingsId(id); };
  const canConfigure = isTaskAdministrator(user);
  useLayoutEffect(() => { if (!canConfigure) setSettingsId(""); }, [canConfigure]);
  const canDelete = Boolean(user?.roles.includes("super_admin") && permissions.includes("task:delete"));
  const settingsTask = board.candidates.find(task => task.id === settingsId);
  const deleteTask = async (id: string) => {
    const task = board.candidates.find(task => task.id === id);
    if (!task || !canDelete || deleting.current) return;
    deleting.current = true;
    try {
      if (!await feedback.confirm("删除任务", `确定删除“${task.title}”？任务的附件和阶段记录也将删除，已生成的报告快照保留。`, "删除任务")) return;
      setDeletingId(id);
      await requestJson(`/api/v1/management/tasks/${encodeURIComponent(id)}`, { method: "DELETE" });
      store.updateBoard(value => ({ ...value, candidates: value.candidates.filter(item => item.id !== id), attachments: value.attachments.filter(item => item.candidateId !== id), evidence: value.evidence.filter(item => item.candidateId !== id) }));
      setSelectedId(current => current === id ? "" : current);
      setDetailId(current => current === id ? "" : current);
      setSettingsId(current => current === id ? "" : current);
      feedback.notify("任务已删除");
    } catch (error) { feedback.notify(error instanceof Error ? error.message : "删除失败，请重试", true); }
    finally { deleting.current = false; setDeletingId(""); }
  };
  return <><div className="platform-workbench">
    <div className="react-task-board" hidden={view !== "tasks"}><TaskBoard board={board} active={view === "tasks"} store={store} selectedId={selectedId} openTask={openTask} notify={feedback.notify} onSettings={canConfigure ? openSettings : undefined} onDelete={canDelete ? id => void deleteTask(id) : undefined} deletingId={deletingId} /></div>
    {permissions.includes("settings:read") && <section id="settings-workspace" className="settings-workspace" hidden={view !== "settings"}><PlatformSettings board={board} store={store} active={view === "settings"} /><GalaxyLinksSettings board={board} store={store} active={view === "settings"} /><CompatibilitySettings board={board} store={store} active={view === "settings"} />{user?.roles.includes("super_admin") && permissions.includes("identity:manage") && <PersonnelSettings board={board} store={store} active={view === "settings"} />}<AiCapabilitiesSettings active={view === "settings"} /><TaskDefaultsSettings board={board} store={store} active={view === "settings"} /></section>}
  </div>{settingsTask && canConfigure && createPortal(<TaskSettingsDialog key={settingsTask.id} task={settingsTask} board={board} store={store} onClose={() => setSettingsId("")} />, document.body)}{newTaskOpen && permissions.includes("task:create") && <NewTaskDialog board={board} store={store} onCreated={setSelectedId} onClose={closeNewTask} />}{detailId && createPortal(<div className="platform-overlays"><TaskDetailLoader key={`${detailId}:${focusedTargetId}`} board={board} store={store} taskId={detailId} focusedTarget={focusedTargetId} onClose={() => { setDetailId(""); setFocusedTargetId(""); }} /></div>, document.body)}</>;
}
