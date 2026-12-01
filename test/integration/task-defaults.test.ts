import assert from "node:assert/strict";
import { it } from "node:test";
import { releaseFlowHttp } from "../helpers/release-flow-http.js";
import type { DeliveryProject, ReleaseCandidate, WorkflowBoard } from "../../src/release-testing/types.js";
import { initialTaskDraft, reconcileTaskDraft, selectTaskProject, selectTaskRelatedIds, taskFormData } from "../../frontend/features/testing/new-task-model.js";

async function fixture() {
  const f = await releaseFlowHttp();
  const timestamp = new Date().toISOString();
  await f.repository.savePersonnel(["app-person", "web-person", "tools-person", "manual-person", "disabled-person"].map((id, index) => ({ id, userId: `dd-${id}`, name: ["林泽", "陈晨", "蒋芊", "丁伟柳", "已停用人员"][index]!, enabled: id !== "disabled-person", createdAt: timestamp, updatedAt: timestamp })));
  const web = await f.json<DeliveryProject>("/api/v1/management/projects", "POST", { name: "Web 项目", owner: "负责人", business: "web" }, "root", 201);
  const tools = await f.json<DeliveryProject>("/api/v1/management/projects", "POST", { name: "效能项目", owner: "负责人", business: "productivity" }, "root", 201);
  const save = (business: string, relatedIds: unknown, actor = "root", status = 200) => f.json(`/api/v1/management/task-defaults/${business}`, "PATCH", { relatedIds }, actor, status);
  return { ...f, web, tools, save };
}

it("persists independent defaults per business and only allows super administrators to change valid people", async () => {
  const f = await fixture();
  try {
    const empty = await f.json<WorkflowBoard>("/api/v1/management/board");
    assert.deepEqual(empty.taskDefaults, { app: { relatedIds: [] }, web: { relatedIds: [] }, productivity: { relatedIds: [] } });
    await f.save("app", ["app-person"], "admin", 403);
    await f.save("app", ["app-person"], "member", 403);
    for (const value of [undefined, "app-person", ["missing"], ["disabled-person"], [1], Array(51).fill("app-person")]) await f.save("app", value, "root", 400);
    await f.save("unknown", [], "root", 400);
    await Promise.all([f.save("app", ["app-person", "app-person"]), f.save("web", ["web-person"]), f.save("productivity", ["tools-person"])]);
    assert.deepEqual(await f.repository.getTaskDefaults(), { app: { relatedIds: ["app-person"] }, web: { relatedIds: ["web-person"] }, productivity: { relatedIds: ["tools-person"] } });
    const board = await f.json<WorkflowBoard>("/api/v1/management/board", "GET", undefined, "admin");
    assert.deepEqual(board.taskDefaults, await f.repository.getTaskDefaults());
    await f.save("web", []);
    assert.deepEqual((await f.repository.getTaskDefaults()).app.relatedIds, ["app-person"]);
    assert.deepEqual((await f.repository.getTaskDefaults()).web.relatedIds, []);
  } finally { await f.close(); }
});

it("inherits defaults on creation, respects explicit overrides and leaves existing tasks unchanged", async () => {
  const f = await fixture();
  try {
    await f.save("app", ["app-person"]); await f.save("web", ["web-person"]); await f.save("productivity", ["tools-person"]);
    const create = (projectId: string, extra: object = {}) => f.json<ReleaseCandidate>("/api/v1/management/tasks", "POST", { projectId, title: "默认人员验收", ...extra }, "root", 201);
    const app = await create(f.project.id), web = await create(f.web.id), tools = await create(f.tools.id);
    assert.deepEqual(app.assignees?.relatedIds, ["app-person"]); assert.deepEqual(app.developers, ["林泽"]);
    assert.deepEqual(web.assignees?.relatedIds, ["web-person"]); assert.deepEqual(tools.assignees?.relatedIds, ["tools-person"]);
    const removed = await create(f.project.id, { assignees: { ownerId: "", supportIds: [], relatedIds: [] } });
    assert.deepEqual(removed.assignees?.relatedIds, []); assert.deepEqual(removed.developers, []);
    const explicit = await create(f.project.id, { assignees: { ownerId: "", supportIds: [], relatedIds: ["manual-person"] } });
    assert.deepEqual(explicit.assignees?.relatedIds, ["manual-person"]);
    const partial = await create(f.project.id, { assignees: { ownerId: "", supportIds: [] } });
    assert.deepEqual(partial.assignees?.relatedIds, ["app-person"]);
    await f.save("app", ["manual-person"]);
    assert.deepEqual((await f.read(app.id)).assignees, app.assignees);
    await f.repository.savePersonnel((await f.repository.listPersonnel()).filter(person => person.id !== "manual-person"));
    assert.deepEqual((await create(f.project.id)).assignees?.relatedIds, []);
    assert.deepEqual((await f.json<WorkflowBoard>("/api/v1/management/board")).taskDefaults?.app.relatedIds, []);
  } finally { await f.close(); }
});

it("replaces automatic choices on business changes while retaining manual additions and same-business removals", async () => {
  const f = await fixture();
  try {
    await f.save("app", ["app-person"]); await f.save("web", ["web-person", "manual-person"]); await f.save("productivity", ["tools-person"]);
    const otherApp = await f.json<DeliveryProject>("/api/v1/management/projects", "POST", { name: "另一 App", owner: "负责人", business: "app" }, "root", 201);
    const board = await f.json<WorkflowBoard>("/api/v1/management/board");
    let draft = selectTaskProject(board, initialTaskDraft(board), f.project.id);
    assert.deepEqual(draft.relatedIds, ["app-person"]);
    draft = selectTaskRelatedIds(draft, ["manual-person"]);
    draft = selectTaskProject(board, draft, otherApp.id);
    assert.deepEqual(draft.relatedIds, ["manual-person"], "same-business changes must not reinsert a removed default");
    draft = selectTaskProject(board, draft, f.web.id);
    assert.deepEqual(draft.relatedIds, ["web-person", "manual-person"]);
    draft = selectTaskProject(board, draft, f.tools.id);
    assert.deepEqual(draft.relatedIds, ["tools-person", "manual-person"], "a manual selection stays manual even when another business also defaults to it");
    draft = selectTaskRelatedIds(draft, []);
    assert.equal(reconcileTaskDraft(board, draft).draft, draft);
    assert.deepEqual(JSON.parse(taskFormData(board, draft).get("assignees") as string).relatedIds, []);
    const changed = { ...board, projects: board.projects.map(project => project.id === f.tools.id ? { ...project, business: "app" as const } : project) };
    assert.deepEqual(reconcileTaskDraft(changed, draft).draft.relatedIds, ["app-person"]);
  } finally { await f.close(); }
});
