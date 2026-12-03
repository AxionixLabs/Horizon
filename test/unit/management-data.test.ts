import { emptyTaskTypeCounts } from "../../src/release-testing/task-types.js";
import assert from "node:assert/strict";
import { it } from "node:test";
import { requestJson, ApiError } from "../../frontend/shared/api.js";
import { createBoardStore, loadBoard } from "../../frontend/features/testing/board-store.js";
import { movedIds } from "../../frontend/features/testing/board-model.js";
import { DEFAULT_TASK_QUERY, type TaskWorkspaceBoard as WorkflowBoard } from "../../src/release-testing/task-catalog.js";

const board = (count = 0): WorkflowBoard => ({ taskQuery: { ...DEFAULT_TASK_QUERY }, taskPage: { taskTypeCounts: emptyTaskTypeCounts(), actionableP0Count: 0, attentionCounts: { all: 0, blocked: 0, paused: 0, ready: 0 }, page: 1, pageSize: 24, total: count, counts: { active: count, actionable: 0, history: 0, archived: 0, all: count, attention: 0 } }, taskOverview: { total: count, projects: [] }, stages: [], projects: [], candidates: [], targets: [], evidence: [], attachments: [], metrics: { activeCandidates: count, blockedCandidates: 0, awaitingReview: 0, readyToLaunch: 0 } });
const deferred = <T>() => {
  let resolve!: (value: T) => void, reject!: (reason: Error) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
};

it("ignores detail responses after switching or closing and protects a confirmed detail write", async () => {
  const fetchBefore = globalThis.fetch;
  const replies = [deferred<Response>(), deferred<Response>(), deferred<Response>(), deferred<Response>()];
  let index = 0;
  globalThis.fetch = async () => replies[index++]!.promise;
  const store = createBoardStore(async () => board());
  const response = (id: string, title = id) => new Response(JSON.stringify({ task: { id, title }, evidence: [], attachments: [] }), { headers: { "content-type": "application/json" } });
  const settle = () => new Promise<void>(resolve => setImmediate(resolve));
  try {
    await store.refresh();
    store.selectDetail("a"); store.selectDetail("b");
    replies[1]!.resolve(response("b")); await settle();
    replies[0]!.resolve(response("a")); await settle();
    assert.equal(store.getSnapshot().detail?.task.id, "b");
    const reading = store.refreshDetail();
    store.updateTask({ ...store.getSnapshot().detail!.task, title: "已保存" });
    replies[2]!.resolve(response("b", "保存前")); await reading;
    assert.equal(store.getSnapshot().detail?.task.title, "已保存");
    store.selectDetail("c"); store.selectDetail("");
    replies[3]!.resolve(response("c")); await settle();
    assert.equal(store.getSnapshot().detail, undefined);
  } finally { store.dispose(); globalThis.fetch = fetchBefore; }
});

it("keeps the newest board and joins superseded reads instead of reverting saved state", async () => {
  const reads = [deferred<WorkflowBoard>(), deferred<WorkflowBoard>(), deferred<WorkflowBoard>()];
  const signals: AbortSignal[] = [];
  const store = createBoardStore(signal => { signals.push(signal!); return reads[signals.length - 1]!.promise; });
  let changes = 0;
  const unsubscribe = store.subscribe(() => { changes++; });
  const first = store.refresh(), second = store.refresh();
  assert.equal(signals[0]!.aborted, true);
  reads[1]!.resolve(board(2));
  await second;
  reads[0]!.resolve(board(1)); // An adapter may ignore cancellation.
  assert.equal((await first).metrics.activeCandidates, 2);
  assert.equal(store.getSnapshot().board?.metrics.activeCandidates, 2);
  assert.equal(changes, 2, "identical loading snapshots do not notify subscribers twice");
  const failure = store.refresh();
  reads[2]!.reject(new Error("暂时离线"));
  await assert.rejects(failure, /暂时离线/);
  assert.equal(store.getSnapshot().board?.metrics.activeCandidates, 2);
  assert.equal(store.getSnapshot().loading, false);
  assert.equal(store.getSnapshot().error, "暂时离线");
  unsubscribe(); store.dispose();
});

it("does not publish cancellation from an older request over a successful newer read", async () => {
  const reads = [deferred<WorkflowBoard>(), deferred<WorkflowBoard>()];
  let index = 0;
  const store = createBoardStore(() => reads[index++]!.promise);
  const first = store.refresh(), second = store.refresh();
  reads[0]!.reject(new DOMException("cancelled", "AbortError"));
  reads[1]!.resolve(board(3));
  assert.equal((await first).metrics.activeCandidates, 3);
  await second;
  assert.equal(store.getSnapshot().error, "");
  store.dispose();
});

it("keeps background refreshes visually quiet while retaining initial loading and read errors", async () => {
  const reads = [deferred<WorkflowBoard>(), deferred<WorkflowBoard>(), deferred<WorkflowBoard>()];
  let index = 0;
  const store = createBoardStore(() => reads[index++]!.promise);
  const first = store.refresh({ background: true });
  assert.equal(store.getSnapshot().loading, true);
  reads[0]!.resolve(board(1)); await first;
  const refresh = store.refresh({ background: true });
  assert.equal(store.getSnapshot().loading, false);
  assert.equal(store.getSnapshot().board?.metrics.activeCandidates, 1);
  reads[1]!.resolve(board(2)); await refresh;
  assert.equal(store.getSnapshot().board?.metrics.activeCandidates, 2);
  const failed = store.refresh({ background: true });
  reads[2]!.reject(new Error("刷新失败"));
  await assert.rejects(failed, /刷新失败/);
  assert.equal(store.getSnapshot().loading, false);
  assert.equal(store.getSnapshot().board?.metrics.activeCandidates, 2);
  store.dispose();
});

it("preserves identical entities and reading order until an explicit refresh applies remote ordering", async () => {
  const initial = board();
  initial.projects = ["a", "b"].map(id => ({ id, name: id, business: "app", owner: "owner", logoDataUrl: "", status: "active", apps: [], targets: [], createdAt: "now", updatedAt: "now" }));
  let remote = structuredClone(initial), calls = 0;
  const store = createBoardStore(async () => { calls++; return structuredClone(remote); });
  await store.refresh(); const before = store.getSnapshot().board!;
  let notifications = 0; store.subscribe(() => { notifications++; });
  await store.refresh({ background: true, automatic: true });
  assert.equal(store.getSnapshot().board, before); assert.equal(notifications, 0);
  remote.projects.reverse(); remote.projects[0]!.name = "renamed";
  await store.refresh({ background: true, automatic: true });
  assert.deepEqual(store.getSnapshot().board!.projects.map(project => project.id), ["a", "b"]);
  assert.equal(store.getSnapshot().board!.projects[0], before.projects[0]);
  assert.equal(store.getSnapshot().board!.projects[1]!.name, "renamed");
  assert.equal(store.getSnapshot().orderPending, true);
  const release = store.holdUpdates(), count = calls;
  await store.refresh({ background: true, automatic: true }); assert.equal(calls, count);
  release(); release(); assert.equal(store.isPaused(), false);
  await store.refresh({ background: true });
  assert.deepEqual(store.getSnapshot().board!.projects.map(project => project.id), ["b", "a"]);
  assert.equal(store.getSnapshot().orderPending, false);
  store.dispose();
});

it("joins automatic reads, defers an in-flight response during drag and ignores reads after logout", async () => {
  const initial = deferred<WorkflowBoard>(), remote = deferred<WorkflowBoard>(), late = deferred<WorkflowBoard>();
  const reads = [initial, remote, late]; let index = 0;
  const store = createBoardStore(() => reads[index++]!.promise);
  const first = store.refresh(); initial.resolve(board(1)); await first;
  const refresh = store.refresh({ background: true, automatic: true });
  assert.equal(store.refresh({ background: true, automatic: true }), refresh);
  const release = store.holdUpdates(); remote.resolve(board(2)); await refresh;
  assert.equal(store.getSnapshot().board!.metrics.activeCandidates, 1);
  release(); const final = store.refresh(); store.dispose(); late.resolve(board(3));
  await assert.rejects(final, (error: unknown) => error instanceof DOMException && error.name === "AbortError");
  assert.equal(store.getSnapshot().board!.metrics.activeCandidates, 1);
});

it("moves complete unique ID sets without mutating the source or accepting foreign IDs", () => {
  const ids = ["a", "b", "c"];
  assert.deepEqual(movedIds(ids, "c", "a"), ["c", "a", "b"]);
  assert.deepEqual(movedIds(ids, "a", "c"), ["b", "c", "a"]);
  assert.deepEqual(ids, ["a", "b", "c"]);
  assert.equal(movedIds(ids, "a", "a"), undefined);
  assert.equal(movedIds(ids, "foreign", "b"), undefined);
  assert.equal(movedIds(ids, "a", "foreign"), undefined);
  assert.equal(movedIds(["a", "b", "b"], "a", "b"), undefined);
});

it("discards an automatic response captured before an interaction that has already ended", async () => {
  const remote = deferred<WorkflowBoard>(); let reads = 0;
  const store = createBoardStore(async () => ++reads === 1 ? board(1) : remote.promise);
  await store.refresh();
  const pending = store.refresh({ background: true, automatic: true });
  const release = store.holdUpdates(); release();
  remote.resolve(board(2)); await pending;
  assert.equal(store.getSnapshot().board!.metrics.activeCandidates, 1, "an old response must not merge after the interaction's protection has ended");
  store.dispose();
});

it("releases nested interaction holds once and leaves an explicit refresh authoritative", async () => {
  const response = deferred<WorkflowBoard>(); let reads = 0, ready = 0;
  const store = createBoardStore(async () => ++reads === 1 ? board(1) : response.promise);
  await store.refresh(); store.subscribeActivity(() => { ready++; });
  const drag = store.holdUpdates(), save = store.holdUpdates();
  const manual = store.refresh({ background: true });
  await store.refresh({ background: true, automatic: true }); assert.equal(reads, 2);
  drag(); drag(); assert.equal(store.isPaused(), true); assert.equal(ready, 0);
  response.resolve(board(3)); await manual;
  assert.equal(store.getSnapshot().board!.metrics.activeCandidates, 3);
  save(); save(); assert.equal(store.isPaused(), false); assert.equal(ready, 1);
  store.dispose();
});

it("protects confirmed writes from an older board response and keeps them when refresh fails", async () => {
  const initial = deferred<WorkflowBoard>(), stale = deferred<WorkflowBoard>(), failed = deferred<WorkflowBoard>();
  const reads = [initial, stale, failed];
  let index = 0;
  const store = createBoardStore(() => reads[index++]!.promise);
  const loading = store.refresh(); initial.resolve(board(1)); await loading;
  const oldRead = store.refresh();
  store.updateBoard(current => ({ ...current, metrics: { ...current.metrics, activeCandidates: 2 } }));
  stale.resolve(board(1));
  assert.equal((await oldRead).metrics.activeCandidates, 2);
  const refresh = store.refresh(); failed.reject(new Error("暂时离线"));
  await assert.rejects(refresh, /暂时离线/);
  assert.equal(store.getSnapshot().board?.metrics.activeCandidates, 2);
  store.dispose();
});

it("retains structured API details without letting the response overwrite error identity or status", () => {
  const error = new ApiError("请选择联系人", 409, { candidates: [{ userId: "fixture" }], message: "untrusted", status: 200, name: "untrusted" });
  assert.equal(error.status, 409);
  assert.equal(error.message, "请选择联系人");
  assert.equal(error.name, "ApiError");
  assert.deepEqual(error.details?.candidates, [{ userId: "fixture" }]);
});

it("uses a single JSON transport for JSON, multipart, empty responses and board validation", async t => {
  const calls: RequestInit[] = [];
  t.mock.method(globalThis, "fetch", async (_: unknown, init: RequestInit) => { calls.push(init); return Response.json(board()); });
  await loadBoard();
  await requestJson("/api/test", { method: "PATCH", body: JSON.stringify({ ids: [] }) });
  const files = new FormData(); files.append("document", new Blob(["submission"]), "test.txt");
  await requestJson("/api/test", { method: "POST", body: files });
  assert.equal(new Headers(calls[1]!.headers).get("content-type"), "application/json");
  assert.equal(new Headers(calls[2]!.headers).has("content-type"), false);
  assert.equal(calls[2]!.credentials, "same-origin");
  assert.equal(calls[2]!.body, files);
  t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 204 }));
  assert.equal(await requestJson("/api/test", { method: "DELETE" }), undefined);
  t.mock.method(globalThis, "fetch", async () => Response.json({ invalid: true }));
  await assert.rejects(loadBoard(), /数据格式不完整/);
  await assert.rejects(requestJson("https://example.com/api/test"), /请求地址无效/);
});

it("distinguishes rejection, invalid response, timeout and cancellation without retrying writes", async t => {
  let calls = 0;
  t.mock.method(globalThis, "fetch", async () => { calls++; return Response.json({ error: "任务排序必须包含当前全部任务" }, { status: 409 }); });
  await assert.rejects(requestJson("/api/test", { method: "PATCH", body: "{}" }), (error: unknown) => error instanceof ApiError && error.status === 409 && /全部任务/.test(error.message));
  assert.equal(calls, 1);
  t.mock.method(globalThis, "fetch", async () => new Response("<html>private upstream message</html>"));
  await assert.rejects(requestJson("/api/test"), /数据格式不完整/);
  t.mock.method(globalThis, "fetch", async () => { throw new Error("raw network detail"); });
  await assert.rejects(requestJson("/api/test"), /连接中断/);
  t.mock.method(globalThis, "fetch", (_: unknown, init: RequestInit) => new Promise((_, reject) => {
    init.signal!.addEventListener("abort", () => reject(init.signal!.reason), { once: true });
  }));
  await assert.rejects(requestJson("/api/test", {}, 5), /请求超时/);
  const controller = new AbortController();
  const read = requestJson("/api/test", { signal: controller.signal });
  controller.abort();
  await assert.rejects(read, (error: unknown) => error instanceof DOMException && error.name === "AbortError");
});
