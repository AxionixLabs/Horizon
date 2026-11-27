import type { WorkflowBoard } from "../../../src/release-testing/types.js";
import { ApiError, requestJson } from "../../shared/api.js";

export async function loadBoard(signal?: AbortSignal): Promise<WorkflowBoard> {
  const value = await requestJson<unknown>("/api/v1/management/board", { signal });
  if (!value || typeof value !== "object" || !["projects", "candidates", "stages", "targets", "evidence", "attachments"].every(key => Array.isArray((value as Record<string, unknown>)[key]))
    || !("metrics" in value) || !value.metrics) throw new ApiError("数据格式不完整，请刷新重试");
  return value as WorkflowBoard;
}

interface BoardSnapshot { board?: WorkflowBoard; loading: boolean; error: string }

/** One authoritative snapshot. Overlapping reads resolve to the newest read,
 * so a slow response cannot undo a saved order or a workflow transition. */
export function createBoardStore(read: typeof loadBoard = loadBoard) {
  let snapshot: BoardSnapshot = { loading: false, error: "" };
  const listeners = new Set<() => void>();
  let generation = 0;
  let controller: AbortController | undefined;
  let pending: Promise<WorkflowBoard>;
  const publish = (next: BoardSnapshot) => { snapshot = next; listeners.forEach(listener => listener()); };
  return {
    getSnapshot: () => snapshot,
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    /** Commit a confirmed write locally before the next read. In-flight reads
     * must not replace it with a snapshot captured before the write. */
    updateBoard(update: (board: WorkflowBoard) => WorkflowBoard) {
      if (!snapshot.board) return;
      const board = update(snapshot.board);
      ++generation;
      controller?.abort();
      pending = Promise.resolve(board);
      publish({ board, loading: false, error: "" });
    },
    refresh(options: { background?: boolean } = {}): Promise<WorkflowBoard> {
      const current = ++generation;
      controller?.abort();
      controller = new AbortController();
      publish({ ...snapshot, loading: !options.background || !snapshot.board, error: "" });
      pending = read(controller.signal).then(value => {
        if (current !== generation) return pending;
        publish({ board: value, loading: false, error: "" });
        return value;
      }, error => {
        if (current !== generation) return pending;
        publish({ ...snapshot, loading: false, error: error instanceof Error ? error.message : "数据暂时无法加载，请重试" });
        throw error;
      });
      return pending;
    },
    dispose() { controller?.abort(); listeners.clear(); },
  };
}

export type BoardStore = ReturnType<typeof createBoardStore>;
