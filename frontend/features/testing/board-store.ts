import type { ReleaseCandidate } from "../../../src/release-testing/types.js";
import { DEFAULT_TASK_QUERY, parseTaskQuery, type TaskDetailData, type TaskQuery, type TaskWorkspaceBoard } from "../../../src/release-testing/task-catalog.js";
import { ApiError, requestJson } from "../../shared/api.js";
import { reconcile } from "../../shared/reconcile.js";
import { platformStorageKey } from "../../../src/branding.js";

export async function loadBoard(signal?: AbortSignal, query: TaskQuery = DEFAULT_TASK_QUERY): Promise<TaskWorkspaceBoard> {
  const params = new URLSearchParams(Object.entries(query).filter(([key, value]) => value !== DEFAULT_TASK_QUERY[key as keyof TaskQuery]).map(([key, value]) => [key, String(value)]));
  const value = await requestJson<unknown>(`/api/v1/management/board${params.size ? `?${params}` : ""}`, { signal });
  if (!value || typeof value !== "object" || !["projects", "candidates", "stages", "targets", "evidence", "attachments"].every(key => Array.isArray((value as Record<string, unknown>)[key]))
    || !("metrics" in value) || !value.metrics || !("taskPage" in value) || !("taskOverview" in value)) throw new ApiError("数据格式不完整，请刷新重试");
  return value as TaskWorkspaceBoard;
}

interface BoardSnapshot { board?: TaskWorkspaceBoard; loading: boolean; error: string; orderPending?: boolean; query: TaskQuery; detail?: TaskDetailData; detailLoading?: boolean; detailError?: string; detailDeleted?: boolean }

function savedQuery(): TaskQuery {
  try { return parseTaskQuery(new URLSearchParams(localStorage.getItem(platformStorageKey("task-query")) ?? "")); } catch { return { ...DEFAULT_TASK_QUERY }; }
}

function retainOrder<T extends { id: string }>(before: T[], after: T[]): T[] {
  const remaining = new Map(after.map(item => [item.id, item]));
  const result: T[] = [];
  for (const item of before) { const next = remaining.get(item.id); if (next) { result.push(next); remaining.delete(item.id); } }
  return [...result, ...remaining.values()];
}

/** One authoritative snapshot. Overlapping reads resolve to the newest read,
 * so a slow response cannot undo a saved order or a workflow transition. */
export function createBoardStore(read: typeof loadBoard = loadBoard) {
  let snapshot: BoardSnapshot = { loading: false, error: "", query: savedQuery() };
  const listeners = new Set<() => void>();
  let generation = 0;
  let controller: AbortController | undefined;
  let pending: Promise<TaskWorkspaceBoard>;
  let reading = false, holds = 0, disposed = false, activityRevision = 0;
  const activity = new Set<() => void>();
  let detailId = "", detailGeneration = 0, detailController: AbortController | undefined;
  const publish = (next: BoardSnapshot) => {
    if (snapshot.board === next.board && snapshot.detail === next.detail && snapshot.detailLoading === next.detailLoading && snapshot.detailError === next.detailError && snapshot.detailDeleted === next.detailDeleted && snapshot.query === next.query && snapshot.loading === next.loading && snapshot.error === next.error && Boolean(snapshot.orderPending) === Boolean(next.orderPending)) return;
    snapshot = next; listeners.forEach(listener => listener());
  };
  const refreshDetail = async () => {
    if (!detailId) return;
    const id = detailId, revision = ++detailGeneration;
    detailController?.abort(); detailController = new AbortController();
    publish({ ...snapshot, detailLoading: !snapshot.detail, detailError: "" });
    try {
      const detail = await requestJson<TaskDetailData>(`/api/v1/management/tasks/${encodeURIComponent(id)}`, { signal: detailController.signal });
      if (revision !== detailGeneration || disposed) return;
      publish({ ...snapshot, detail: reconcile(snapshot.detail, detail), detailLoading: false, detailError: "", detailDeleted: false });
    } catch (error) {
      if (revision !== detailGeneration || disposed) return;
      publish({ ...snapshot, detailLoading: false, detailError: error instanceof Error ? error.message : "任务详情暂时无法读取", detailDeleted: error instanceof ApiError && error.status === 404 });
    }
  };
  return {
    getSnapshot: () => snapshot,
    selectDetail(id: string) {
      detailId = id; ++detailGeneration; detailController?.abort();
      publish({ ...snapshot, detail: undefined, detailError: "", detailDeleted: false, detailLoading: Boolean(id) });
      if (id) void refreshDetail();
    },
    refreshDetail,
    updateTask(task: ReleaseCandidate) {
      ++detailGeneration; detailController?.abort();
      ++generation; controller?.abort(); reading = false;
      const detail = snapshot.detail?.task.id === task.id ? { ...snapshot.detail, task } : snapshot.detail;
      const board = snapshot.board ? { ...snapshot.board, candidates: snapshot.board.candidates.map(value => value.id === task.id ? task : value) } : undefined;
      if (board) pending = Promise.resolve(board);
      publish({ ...snapshot, board, detail, detailLoading: false, loading: false, error: "" });
    },
    setQuery(change: Partial<TaskQuery>) {
      const query = { ...snapshot.query, ...change };
      try { localStorage.setItem(platformStorageKey("task-query"), new URLSearchParams(Object.entries(query).map(([key, value]) => [key, String(value)])).toString()); } catch { /* Storage is optional. */ }
      publish({ ...snapshot, query });
      return this.refresh();
    },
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
    updateBoard(update: (board: TaskWorkspaceBoard) => TaskWorkspaceBoard) {
      if (!snapshot.board) return;
      const board = update(snapshot.board);
      ++generation;
      controller?.abort();
      reading = false;
      pending = Promise.resolve(board);
      publish({ ...snapshot, board: reconcile(snapshot.board, board), loading: false, error: "" });
    },
    refresh(options: { background?: boolean; automatic?: boolean } = {}): Promise<TaskWorkspaceBoard> {
      disposed = false;
      if (options.automatic && holds && snapshot.board) return Promise.resolve(snapshot.board);
      if (options.automatic && reading) return pending;
      const current = ++generation;
      const readActivity = activityRevision;
      controller?.abort();
      controller = new AbortController();
      reading = true;
      publish({ ...snapshot, loading: !options.background || !snapshot.board, error: "" });
      const query = snapshot.query;
      pending = read(controller.signal, query).then(async value => {
        if (disposed) throw new DOMException("Workspace closed", "AbortError");
        if (current !== generation) return pending;
        reading = false;
        // A slow response may arrive after the hold is already released. It was
        // still captured before the interaction and must be read again.
        if (options.automatic && snapshot.board && (holds || readActivity !== activityRevision)) return snapshot.board;
        let orderPending = false;
        if (options.automatic && snapshot.board && JSON.stringify(snapshot.board.taskQuery) === JSON.stringify(value.taskQuery)) {
          const projects = retainOrder(snapshot.board.projects, value.projects);
          const candidates = retainOrder(snapshot.board.candidates, value.candidates);
          const targets = retainOrder(snapshot.board.targets, value.targets);
          orderPending = projects.some((item, index) => item.id !== value.projects[index]?.id)
            || candidates.some((item, index) => item.id !== value.candidates[index]?.id)
            || targets.some((item, index) => item.id !== value.targets[index]?.id);
          const membershipChanged = snapshot.board.candidates.length !== value.candidates.length || snapshot.board.candidates.some(item => !value.candidates.some(next => next.id === item.id));
          orderPending ||= membershipChanged;
          // Keep the visible page anchored. Explicit refresh applies new membership/order.
          const existing = new Map(value.candidates.map(item => [item.id, item]));
          value = { ...value, projects, candidates: membershipChanged ? snapshot.board.candidates.map(item => existing.get(item.id) ?? item) : candidates, targets };
        }
        const board = reconcile(snapshot.board, value)!;
        publish({ ...snapshot, board, query: reconcile(snapshot.query, { ...query, page: value.taskPage.page })!, loading: false, error: "", orderPending });
        await refreshDetail();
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
    dispose() { disposed = true; ++generation; ++detailGeneration; controller?.abort(); detailController?.abort(); detailId = ""; reading = false; listeners.clear(); activity.clear(); },
  };
}

export type BoardStore = ReturnType<typeof createBoardStore>;
