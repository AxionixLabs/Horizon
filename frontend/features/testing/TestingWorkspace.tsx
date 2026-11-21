import { useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { markup, overlays, mountWorkbench } from "virtual:workbench";
import type { WorkflowBoard } from "../../../src/release-testing/types.js";
import type { PageId } from "../../app/modules.js";
import type { BoardStore } from "./board-store.js";
import type { WorkbenchHandle } from "./bridge.js";
import { requestJson } from "../../shared/api.js";
import { TaskBoard } from "./TaskBoard.js";
import { useFeedback } from "../../shared/FeedbackProvider.js";
import { NewTaskDialog } from "./NewTaskDialog.js";

/** One mount per document. Navigation hides views, never reinitializes scripts.
 * Static trusted markup is generated at build time; runtime data comes from API.
 * This bridge is removed module by module during phase 2. */
export function TestingWorkspace({ board, view, store, newTaskOpen, closeNewTask }: { board: WorkflowBoard; view: PageId; store: BoardStore; newTaskOpen: boolean; closeNewTask: () => void }) {
  const feedback = useFeedback();
  const host = useRef<HTMLDivElement>(null);
  const overlayHost = useRef<HTMLDivElement>(null);
  const handle = useRef<WorkbenchHandle | undefined>(undefined);
  const [selectedId, setSelectedId] = useState("");
  useLayoutEffect(() => {
    if (!host.current || !overlayHost.current) return;
    if (!handle.current) {
      host.current.innerHTML = markup;
      overlayHost.current.innerHTML = overlays;
      handle.current = mountWorkbench(board, {
        ...feedback,
        request: <T,>(path: string, options?: RequestInit) => path === "/api/v1/management/board" ? store.refresh() as Promise<T> : requestJson<T>(path, options),
        loadBoard: store.refresh,
      });
    } else handle.current.updateBoard(board);
  }, [board, store, feedback]);
  useLayoutEffect(() => {
    const settings = host.current?.querySelector<HTMLElement>("#settings-workspace");
    if (settings) settings.hidden = view !== "settings";
  }, [view, board]);
  return <><div className="platform-workbench">
    <div className="react-task-board" hidden={view !== "tasks"}><TaskBoard board={board} store={store} selectedId={selectedId} openTask={(id, targetId) => { setSelectedId(id); handle.current?.openTask(id, targetId); }} notify={feedback.notify} /></div>
    <div className="legacy-settings-workbench" ref={host} />
  </div>{createPortal(<div className="platform-overlays" ref={overlayHost} />, document.body)}{newTaskOpen && <NewTaskDialog board={board} store={store} onCreated={setSelectedId} onClose={closeNewTask} />}</>;
}
