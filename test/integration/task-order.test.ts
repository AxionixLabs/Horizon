import assert from "node:assert/strict";
import { it } from "node:test";
import { releaseFlowHttp } from "../helpers/release-flow-http.js";
import type { ReleaseCandidate } from "../../src/release-testing/types.js";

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
