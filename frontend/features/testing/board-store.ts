import type { WorkflowBoard } from "../../../src/release-testing/types.js";
import { ApiError, requestJson } from "../../shared/api.js";
import { reconcile } from "../../shared/reconcile.js";

export async function loadBoard(signal?: AbortSignal): Promise<WorkflowBoard> {
  const value = await requestJson<unknown>("/api/v1/management/board", { signal });
  if (!value || typeof value !== "object" || !["projects", "candidates", "stages", "targets", "evidence", "attachments"].every(key => Array.isArray((value as Record<string, unknown>)[key]))
    || !("metrics" in value) || !value.metrics) throw new ApiError("数据格式不完整，请刷新重试");
  return value as WorkflowBoard;
}

interface BoardSnapshot { board?: WorkflowBoard; loading: boolean; error: string; orderPending?: boolean }

function retainOrder<T extends { id: string }>(before: T[], after: T[]): T[] {
  const remaining = new Map(after.map(item => [item.id, item]));
  const result: T[] = [];
  for (const item of before) { const next = remaining.get(item.id); if (next) { result.push(next); remaining.delete(item.id); } }
  return [...result, ...remaining.values()];
}

/** One authoritative snapshot. Overlapping reads resolve to the newest read,
 * so a slow response cannot undo a saved order or a workflow transition. */
export function createBoardStore(read: typeof loadBoard = loadBoard) {
  let snapshot: BoardSnapshot = { loading: false, error: "" };
  const listeners = new Set<() => void>();
  let generation = 0;
  let controller: AbortController | undefined;
  let pending: Promise<WorkflowBoard>;
  let reading = false, holds = 0, disposed = false, activityRevision = 0;
  const activity = new Set<() => void>();
  const publish = (next: BoardSnapshot) => {
    if (snapshot.board === next.board && snapshot.loading === next.loading && snapshot.error === next.error && Boolean(snapshot.orderPending) === Boolean(next.orderPending)) return;
    snapshot = next; listeners.forEach(listener => listener());
  };
  return {
    getSnapshot: () => snapshot,
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    isPaused: () => holds > 0,
    subscribeActivity(listener: () => void) { activity.add(listener); return () => { activity.delete(listener); }; },
    holdUpdates() {
      holds++; activityRevision++;
      let released = false;
      return () => { if (released) return; released = true; holds--; if (!holds) activity.forEach(listener => listener()); };
    },
    /** Commit a confirmed write locally before the next read. In-flight reads
     * must not replace it with a snapshot captured before the write. */
    updateBoard(update: (board: WorkflowBoard) => WorkflowBoard) {
      if (!snapshot.board) return;
      const board = update(snapshot.board);
      ++generation;
      controller?.abort();
      reading = false;
      pending = Promise.resolve(board);
      publish({ ...snapshot, board: reconcile(snapshot.board, board), loading: false, error: "" });
    },
    refresh(options: { background?: boolean; automatic?: boolean } = {}): Promise<WorkflowBoard> {
      disposed = false;
      if (options.automatic && holds && snapshot.board) return Promise.resolve(snapshot.board);
      if (options.automatic && reading) return pending;
      const current = ++generation;
      const readActivity = activityRevision;
      controller?.abort();
      controller = new AbortController();
      reading = true;
      publish({ ...snapshot, loading: !options.background || !snapshot.board, error: "" });
      pending = read(controller.signal).then(value => {
        if (disposed) throw new DOMException("Workspace closed", "AbortError");
        if (current !== generation) return pending;
        reading = false;
        // A slow response may arrive after the hold is already released. It was
        // still captured before the interaction and must be read again.
        if (options.automatic && snapshot.board && (holds || readActivity !== activityRevision)) return snapshot.board;
        let orderPending = false;
        if (options.automatic && snapshot.board) {
          const projects = retainOrder(snapshot.board.projects, value.projects);
          const candidates = retainOrder(snapshot.board.candidates, value.candidates);
          const targets = retainOrder(snapshot.board.targets, value.targets);
          orderPending = projects.some((item, index) => item.id !== value.projects[index]?.id)
            || candidates.some((item, index) => item.id !== value.candidates[index]?.id)
            || targets.some((item, index) => item.id !== value.targets[index]?.id);
          value = { ...value, projects, candidates, targets };
        }
        const board = reconcile(snapshot.board, value)!;
        publish({ board, loading: false, error: "", orderPending });
        return board;
      }, error => {
        if (disposed) throw error;
        if (current !== generation) return pending;
        reading = false;
        publish({ ...snapshot, loading: false, error: error instanceof Error ? error.message : "数据暂时无法加载，请重试" });
        throw error;
      });
      return pending;
    },
    dispose() { disposed = true; ++generation; controller?.abort(); reading = false; listeners.clear(); activity.clear(); },
  };
}

export type BoardStore = ReturnType<typeof createBoardStore>;
