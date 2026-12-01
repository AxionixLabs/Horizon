import assert from "node:assert/strict";
import { it } from "node:test";
import { flowActor, releaseFlowHttp } from "../helpers/release-flow-http.js";
import type { ReleaseCandidate } from "../../src/release-testing/types.js";
import type { TaskWorkspaceBoard } from "../../src/release-testing/task-catalog.js";
import { ReleaseTestingService } from "../../src/release-testing/service.js";

it("orders a mixed project list with duplicate ranks without changing task content or ownership", async () => {
  const f = await releaseFlowHttp();
  try {
    const a = await f.create([], "A"), c = await f.create([], "C");
    const project = await f.json<{ id: string }>("/api/v1/management/projects", "POST", { name: "另一项目", owner: "负责人" }, "root", 201);
    const create = (title: string) => f.json<ReleaseCandidate>("/api/v1/management/tasks", "POST", { projectId: project.id, title }, "root", 201);
    const b = await create("B"), d = await create("D");
    const original = [a, b, c, d].map((task, index) => ({ ...task, sortOrder: 0, createdAt: `2026-01-01T00:00:0${index}.000Z` }));
    for (const task of original) await f.repository.saveCandidate(task);
    const ids = async () => (await f.repository.taskOrder()).map(task => task.id);
    const move = (id: string, anchorId: string, placement: string, projectId = "") => f.json("/api/v1/management/tasks/move", "PATCH", { projectId, id, anchorId, placement });
    await move(a.id, c.id, "after"); assert.deepEqual(await ids(), [b.id, c.id, a.id, d.id]);
    assert.equal(new Set((await f.repository.taskOrder()).map(task => task.sortOrder)).size, 4);
    await move(a.id, "", "last"); assert.deepEqual(await ids(), [b.id, c.id, d.id, a.id]);
    await move(a.id, "", "first"); assert.deepEqual(await ids(), [a.id, b.id, c.id, d.id]);
    await move(c.id, "", "first", f.project.id); assert.deepEqual(await ids(), [c.id, a.id, b.id, d.id]);
    await move(c.id, "", "last", f.project.id); assert.deepEqual(await ids(), [a.id, c.id, b.id, d.id]);
    await f.json("/api/v1/management/tasks/order", "PATCH", { projectId: f.project.id, ids: [c.id, a.id] });
    assert.deepEqual(await ids(), [c.id, a.id, b.id, d.id]);
    for (const before of original) {
      const { sortOrder: _before, ...content } = before;
      const { sortOrder: _after, ...persisted } = await f.repository.findCandidate(before.id) as ReleaseCandidate;
      assert.deepEqual(persisted, content);
    }
    const additions = await Promise.all([create("并发 1"), f.create([], "并发 2")]);
    const order = await f.repository.taskOrder();
    assert.deepEqual(order.slice(0, 4).map(task => task.id), [c.id, a.id, b.id, d.id]);
    assert.deepEqual(new Set(order.slice(4).map(task => task.id)), new Set(additions.map(task => task.id)));
    assert.equal(new Set(order.map(task => task.sortOrder)).size, 6);
    await f.json("/api/v1/management/tasks/move", "PATCH", { projectId: f.project.id, id: a.id, anchorId: b.id, placement: "before" }, "root", 400);
    await f.json("/api/v1/management/tasks/move", "PATCH", { projectId: "", id: a.id, anchorId: b.id, placement: "before" }, "member", 403);
  } finally { await f.close(); }
});

it("moves new P0 tasks and actual P0 promotions first once, retaining manual order and other sort modes", async () => {
  const f = await releaseFlowHttp();
  try {
    const a = await f.create([], "普通任务 A"), b = await f.create([], "普通任务 B");
    const project = await f.json<{ id: string }>("/api/v1/management/projects", "POST", { name: "另一个项目", owner: "负责人" }, "root", 201);
    const create = (priority: string) => f.json<ReleaseCandidate>("/api/v1/management/tasks", "POST", { projectId: project.id, title: `新建 ${priority}`, priority }, "admin", 201);
    const ids = async () => (await f.repository.taskOrder()).map(task => task.id);
    const boardIds = async (params = "") => (await f.json<TaskWorkspaceBoard>(`/api/v1/management/board?${params}`)).candidates.map(task => task.id);
    const first = await create("P0"), second = await create("P0"), ordinary = await create("P2");
    assert.deepEqual(await ids(), [second.id, first.id, a.id, b.id, ordinary.id]);
    assert.deepEqual(await boardIds(`projectId=${project.id}`), [second.id, first.id, ordinary.id]);
    const promoted = await f.update(b.id, { priority: "P0", expectedUpdatedAt: b.updatedAt }, "admin");
    assert.deepEqual(await ids(), [b.id, second.id, first.id, a.id, ordinary.id]);
    assert.equal((await boardIds())[0], b.id);
    assert.equal((await boardIds(`projectId=${f.project.id}`))[0], b.id);
    assert.equal((await boardIds("sort=created"))[0], ordinary.id, "explicit latest-created sorting remains authoritative");
    await f.json("/api/v1/management/tasks/move", "PATCH", { projectId: "", id: b.id, anchorId: "", placement: "last" });
    const manual = await ids(), moved = await f.read(b.id);
    assert.equal(moved.updatedAt, promoted.updatedAt, "sorting does not alter the content revision");
    await f.update(b.id, { priority: "P0", title: "同为 P0 的普通编辑" }, "admin");
    assert.deepEqual(await ids(), manual, "saving the same priority does not undo a manual move");
    assert.equal((await f.read(b.id)).sortOrder, moved.sortOrder);
    await f.update(b.id, { priority: "P3" }, "admin");
    assert.deepEqual(await ids(), manual, "demotion retains the current position");
    await f.update(b.id, { priority: "P0" }, "admin");
    assert.equal((await ids())[0], b.id, "a later promotion is a new one-time move");
    assert.deepEqual(await f.read(a.id), a, "unrelated task data and rank stay unchanged");
  } finally { await f.close(); }
});

it("promotes beyond pagination with legacy ranks and atomically rolls back rejected or failed P0 writes", async () => {
  const f = await releaseFlowHttp();
  try {
    const service = new ReleaseTestingService(f.repository), first = await f.create([], "首位"), last = await f.create([], "待升级");
    for (let index = 0; index < 28; index++) await f.repository.saveCandidate({ ...first, id: `old-${index}`, title: `旧任务 ${index}`, sortOrder: index % 2 ? undefined : -1024 });
    const before = await f.repository.listCandidates();
    await f.update(last.id, { priority: "P0" }, "member", 403);
    await f.update(last.id, { priority: "P0", expectedUpdatedAt: "stale" }, "admin", 400);
    assert.deepEqual(await f.repository.listCandidates(), before);
    const evidence = await f.repository.listEvidence(), append = f.repository.appendEvidence.bind(f.repository);
    f.repository.appendEvidence = async record => { await append(record); throw new Error("history unavailable"); };
    await assert.rejects(service.updateCandidate(last.id, { priority: "P0", title: "不能部分保存" }, flowActor("admin")), /history unavailable/);
    await assert.rejects(service.createCandidate({ projectId: f.project.id, title: "失败的新建 P0", priority: "P0", assignees: { ownerId: "owner-person", supportIds: [], relatedIds: [] } }, flowActor()), /history unavailable/);
    f.repository.appendEvidence = append;
    assert.deepEqual(await f.repository.listCandidates(), before, "neither content nor ordering is partly saved");
    assert.deepEqual(await f.repository.listEvidence(), evidence);
    await f.update(last.id, { priority: "P0" }, "admin");
    const board = await f.json<TaskWorkspaceBoard>("/api/v1/management/board");
    assert.equal(board.candidates.length, 24); assert.equal(board.candidates[0]?.id, last.id);
    assert.deepEqual((await f.repository.listCandidates()).filter(task => task.id !== last.id), before.filter(task => task.id !== last.id));
    await f.json("/api/v1/management/tasks/move", "PATCH", { projectId: "", id: last.id, anchorId: "", placement: "last" });
    assert.equal((await f.repository.taskOrder()).at(-1)?.id, last.id, "the P0 task remains draggable with legacy ranks");
  } finally { await f.close(); }
});

it("serializes concurrent P0 creation, promotion and manual movement without duplicate ranks or lost content", { timeout: 10000 }, async () => {
  const f = await releaseFlowHttp();
  try {
    const service = new ReleaseTestingService(f.repository), a = await f.create([], "A"), b = await f.create([], "B");
    const completed: string[] = [];
    const added = await Promise.all([1, 2, 3].map(async index => {
      const task = await service.createCandidate({ projectId: f.project.id, title: `并发 P0 ${index}`, priority: "P0" });
      completed.push(task.id); return task;
    }));
    assert.deepEqual((await f.repository.taskOrder()).map(task => task.id), [...completed].reverse().concat([a.id, b.id]));
    completed.length = 0;
    await Promise.all([a, b].map(async task => { await service.updateCandidate(task.id, { priority: "P0" }, flowActor()); completed.push(task.id); }));
    assert.deepEqual((await f.repository.taskOrder()).slice(0, 2).map(task => task.id), [...completed].reverse());
    await Promise.all([
      service.moveTask("", a.id, "", "last"),
      service.updateCandidate(a.id, { priority: "P0", title: "并发保存保留新名称" }, flowActor()),
      service.updateCandidate(b.id, { title: "另一并发编辑" }, flowActor()),
    ]);
    const order = await f.repository.taskOrder();
    assert.equal(order.length, added.length + 2); assert.equal(new Set(order.map(task => task.sortOrder)).size, order.length);
    assert.equal(order.at(-1)?.id, a.id); assert.equal((await f.read(a.id)).title, "并发保存保留新名称");
    assert.equal((await f.read(b.id)).title, "另一并发编辑");
  } finally { await f.close(); }
});
