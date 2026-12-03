import assert from "node:assert/strict";
import { it } from "node:test";
import { Pool } from "pg";
import { catalogFixture } from "../helpers/task-catalog-fixture.js";
import { parseTaskQuery, queryTaskPage, resolveTaskScope, taskSignal, type TaskWorkspaceBoard } from "../../src/release-testing/task-catalog.js";
import { PostgresReleaseTestingRepository } from "../../src/release-testing/repository.js";
import { ReleaseTestingService } from "../../src/release-testing/service.js";
import type { ReleaseCandidate } from "../../src/release-testing/types.js";
import { emptyTaskTypeCounts } from "../../src/release-testing/task-types.js";


it("pages 1000 tasks with full counts, bounded summaries, exact filters and independent details", async () => {
  const f = await catalogFixture();
  try {
    const board = await f.json<TaskWorkspaceBoard>("/api/v1/management/board");
    assert.equal(board.candidates.length, 24); assert.equal(board.taskPage.total, 900);
    assert.equal(board.taskPage.counts.history, 50); assert.equal(board.taskPage.counts.archived, 50);
    assert.equal(board.taskOverview.total, 1000); assert.equal(board.taskOverview.projects[0]!.signals.length, 24);
    assert.deepEqual(board.evidence, []); assert.deepEqual(board.attachments, []);
    assert(board.candidates.every(task => !task.requirement));
    assert(JSON.stringify(board).length < 200_000);
    const second = await f.json<TaskWorkspaceBoard>("/api/v1/management/board?page=2");
    assert(!second.candidates.some(task => board.candidates.some(first => first.id === task.id)));
    const last = await f.json<TaskWorkspaceBoard>("/api/v1/management/board?page=999999");
    assert.equal(last.taskPage.page, 38); assert.equal(last.candidates.length, 12);
    const empty = await f.json<TaskWorkspaceBoard>("/api/v1/management/board?q=%25_%27&page=20");
    assert.equal(empty.taskPage.total, 0); assert.equal(empty.taskPage.page, 1);
    const unknownProject = await f.json<TaskWorkspaceBoard>("/api/v1/management/board?projectId=missing");
    assert.equal(unknownProject.taskPage.total, 0);
    const history = await f.json<TaskWorkspaceBoard>("/api/v1/management/board?view=history&sort=created&pageSize=50");
    assert.equal(history.candidates.length, 50); assert(history.candidates.every(task => taskSignal(task).completed));
    const mine = await f.json<TaskWorkspaceBoard>("/api/v1/management/board?mine=true", "GET", undefined, "member");
    assert.equal(mine.taskPage.total, 0, "display names and caller parameters cannot impersonate an owner");
    const actionable = await f.json<TaskWorkspaceBoard>("/api/v1/management/board?view=actionable");
    assert.equal(actionable.taskPage.total, 100);
    const detail = await f.read("task-0999");
    assert.equal(detail.requirement?.summary?.length, 6000);
    for (const query of ["page=0", "pageSize=101", "sort=bad", "view=bad", "mine=1", "stage=bad", "taskType=bad"]) assert.equal((await f.raw(`/api/v1/management/board?${query}`)).status, 400);
  } finally { await f.close(); }
});

it("filters types before pagination and derives view and attention counts from that same scope", async () => {
  const f = await catalogFixture(60);
  try {
    const tasks = await f.repository.listCandidates();
    for (let index = 0; index < tasks.length; index++) {
      tasks[index]!.taskType = index % 3 === 0 ? "线上问题" : "版本回归";
      await f.repository.saveCandidate(tasks[index]!);
    }
    const read = (extra = "") => f.json<TaskWorkspaceBoard>(`/api/v1/management/board?taskType=${encodeURIComponent("线上问题")}${extra}`);
    const page = await read("&pageSize=5&page=2");
    assert.equal(page.taskQuery.taskType, "线上问题");
    assert.equal(page.candidates.length, 5);
    assert(page.candidates.every(task => task.taskType === "线上问题"));
    assert.equal(page.taskPage.total, 18);
    const typeCounts = { ...emptyTaskTypeCounts(), "线上问题": 18, "版本回归": 36 };
    assert.deepEqual(page.taskPage.taskTypeCounts, typeCounts, "type choices count all matches in the view before type selection and pagination");
    assert.deepEqual(page.taskPage.counts, { active: 18, actionable: 2, history: 1, archived: 1, all: 19, attention: 2 });
    assert.deepEqual(page.taskPage.attentionCounts, { all: 2, blocked: 2, paused: 0, ready: 0 });
    assert.equal((await read("&view=attention")).candidates.length, 2);
    assert.equal((await read("&view=history")).candidates[0]!.id, "task-0030");
    assert.equal((await read("&view=archived")).candidates[0]!.id, "task-0000");
    assert.deepEqual((await read("&view=history")).taskPage.taskTypeCounts, { ...emptyTaskTypeCounts(), "线上问题": 1, "版本回归": 2 });
    assert.deepEqual((await read("&view=archived")).taskPage.taskTypeCounts, { ...emptyTaskTypeCounts(), "线上问题": 1, "版本回归": 2 });
    assert.deepEqual((await read("&view=attention&platform=ios")).taskPage.taskTypeCounts, emptyTaskTypeCounts());
    assert.deepEqual((await read("&view=attention&platform=android")).taskPage.taskTypeCounts, { ...emptyTaskTypeCounts(), "线上问题": 2, "版本回归": 4 }, "multiple platforms count as one task");
    assert.equal((await read("&priority=P0")).taskPage.total, 8);
    assert.deepEqual((await read("&priority=P0")).taskPage.taskTypeCounts, { ...emptyTaskTypeCounts(), "线上问题": 8, "版本回归": 16 });
    for (const query of ["&projectId=missing", "&business=web", "&ownerId=missing", "&unassigned=true", "&q=does-not-exist"]) {
      assert.deepEqual((await read(query)).taskPage.taskTypeCounts, emptyTaskTypeCounts(), query);
    }
    assert.equal((await read("&platform=ios")).taskPage.attentionCounts.all, 0);
    const empty = await f.json<TaskWorkspaceBoard>(`/api/v1/management/board?taskType=${encodeURIComponent("技术预研")}&page=9`);
    assert.equal(empty.taskPage.total, 0); assert.equal(empty.taskPage.page, 1);
    assert.deepEqual(empty.taskPage.taskTypeCounts, typeCounts, "an empty selected type does not hide alternatives");
    assert.equal((await f.json<TaskWorkspaceBoard>("/api/v1/management/board?taskType=")).taskPage.total, 54);
  } finally { await f.close(); }
});

it("counts actionable P0 tasks across pages and views using the same actor, filter and platform scope", async () => {
  const f = await catalogFixture(40);
  try {
    const task = await f.read("task-0031");
    task.priority = "P0";
    const ios = task.targetProgress!["home-ios"]!;
    ios.currentProgress = "release-flow"; ios.releaseState = "pending-signature";
    await f.repository.saveCandidate(task);
    const read = (query = "", actor = "root") => f.json<TaskWorkspaceBoard>(`/api/v1/management/board?${query}`, "GET", undefined, actor);
    const first = await read();
    assert(!first.candidates.some(item => item.id === task.id), "urgent task is outside the first page");
    assert.equal(first.taskPage.counts.actionable, 4);
    assert.equal(first.taskPage.actionableP0Count, 1, "two actionable platforms count as one task");
    for (const query of ["page=2", "view=history", "view=archived", "view=actionable&pageSize=1", "priority=P0", "platform=android", "platform=ios"]) {
      assert.equal((await read(query)).taskPage.actionableP0Count, 1, query);
    }
    for (const query of ["platform=server", "priority=P1", "q=task-0002", "projectId=missing", "unassigned=true"]) {
      assert.equal((await read(query)).taskPage.actionableP0Count, 0, query);
    }
    assert.equal((await read("", "member")).taskPage.actionableP0Count, 0);
    assert.equal((await read("platform=android", "admin")).taskPage.actionableP0Count, 0);
    assert.equal((await read("platform=ios", "admin")).taskPage.actionableP0Count, 1);
    await f.repository.saveCandidate({ ...task, archivedAt: task.updatedAt });
    assert.equal((await read()).taskPage.actionableP0Count, 0, "archived tasks never raise a pending reminder");
  } finally { await f.close(); }
});

it("keeps uploaded attachments separate from execution evidence in task summaries", async () => {
  const f = await catalogFixture(2);
  try {
    await f.repository.saveAttachment({ id: "task-0001-file", candidateId: "task-0001", fileName: "提测单.pdf", mediaType: "application/pdf", size: 1, data: Buffer.from("x"), createdAt: new Date().toISOString() });
    const board = await f.json<TaskWorkspaceBoard>("/api/v1/management/board");
    const task = board.candidates.find(value => value.id === "task-0001");
    assert(task);
    assert.equal(task.evidenceCount, 0);
    assert.equal(task.attachmentCount, 1);
    assert.deepEqual(board.evidence, []);
    assert.deepEqual(board.attachments, []);
  } finally { await f.close(); }
});

it("allows only administrators to archive complete tasks and restore them while preserving content", async () => {
  const f = await catalogFixture(30);
  try {
    const task = await f.read("task-0010");
    await f.repository.saveAttachment({ id: "kept-evidence", candidateId: task.id, fileName: "验收记录.txt", mediaType: "text/plain", size: 3, data: Buffer.from("abc"), createdAt: task.updatedAt });
    const archive = (id: string, revision: string, archived = true, actor = "root", status = 200) => f.json<ReleaseCandidate>(`/api/v1/management/tasks/${id}/archive`, "POST", { archived, expectedUpdatedAt: revision }, actor, status);
    const service = new ReleaseTestingService(f.repository);
    const owner = { roles: ["member"], personnelUserId: "owner-user" };
    await assert.rejects(service.archiveTask(task.id, true, task.updatedAt, owner), /仅管理员可以归档或恢复任务/);
    assert.equal((await f.read(task.id)).archivedAt, undefined);
    await archive(task.id, task.updatedAt, true, "member", 403);
    await archive(task.id, "stale", true, "root", 400);
    const incomplete = await f.read("task-0001");
    await archive(incomplete.id, incomplete.updatedAt, true, "root", 400);
    const archived = await archive(task.id, task.updatedAt, true, "admin");
    assert(archived.archivedAt); assert.equal(archived.requirement?.summary, task.requirement?.summary);
    await assert.rejects(service.archiveTask(task.id, false, archived.updatedAt, owner), /仅管理员可以归档或恢复任务/);
    await archive(task.id, archived.updatedAt, false, "member", 403);
    assert.equal((await f.read(task.id)).archivedAt, archived.archivedAt);
    await f.update(task.id, { title: "不能编辑归档任务" }, "root", 403);
    assert.equal((await f.repository.listAttachments(task.id)).length, 1);
    const restored = await archive(task.id, archived.updatedAt, false);
    assert.equal(restored.archivedAt, undefined);
    assert.equal((await f.repository.listAttachments(task.id)).length, 1);
    const mixed = await f.read("task-0020"); delete mixed.archivedAt;
    mixed.targetProgress![mixed.linkedTargets[1]!]!.releaseState = "pending-release";
    await f.repository.saveCandidate(mixed);
    assert.equal(taskSignal(mixed).completed, false);
    await archive(mixed.id, mixed.updatedAt, true, "root", 400);
  } finally { await f.close(); }
});

it("relative ordering retains hidden and newly created tasks and preserves content revisions", async () => {
  const f = await catalogFixture(60);
  try {
    const source = await f.read("task-0059");
    const move = (id: string, anchorId: string, placement: string) => f.json("/api/v1/management/tasks/move", "PATCH", { projectId: f.project.id, id, anchorId, placement });
    await Promise.all([move(source.id, "task-0001", "before"), move("task-0058", "task-0002", "after")]);
    const order = await f.repository.taskOrder(f.project.id);
    assert.equal(order.length, 60); assert.equal(new Set(order.map(task => task.id)).size, 60);
    assert.equal(order.findIndex(task => task.id === source.id) + 1, order.findIndex(task => task.id === "task-0001"));
    assert.equal((await f.read(source.id)).updatedAt, source.updatedAt);
    const newTask = await f.create();
    await move(source.id, newTask.id, "after");
    assert.equal((await f.repository.taskOrder(f.project.id)).at(-1)!.id, source.id);
    await move(source.id, "", "first");
    assert.equal((await f.repository.taskOrder(f.project.id))[0]!.id, source.id);
    await move(source.id, "", "last");
    assert.equal((await f.repository.taskOrder(f.project.id)).at(-1)!.id, source.id);
    await f.json("/api/v1/management/tasks/move", "PATCH", { projectId: "other", id: source.id, anchorId: "task-0001", placement: "before" }, "root", 400);
  } finally { await f.close(); }
});

it("PostgreSQL pagination and aggregate signals match the memory repository", { skip: !process.env.TASK_CATALOG_TEST_PG }, async () => {
  const f = await catalogFixture(120), pool = new Pool({ connectionString: process.env.TASK_CATALOG_TEST_PG });
  const schema = `catalog_${Date.now()}`;
  const client = await pool.connect();
  try {
    await client.query(`CREATE SCHEMA ${schema}`);
    await client.query(`SET search_path TO ${schema}`);
    await client.query("CREATE TABLE release_testing_candidates(id text PRIMARY KEY, project_id text, data jsonb, updated_at timestamptz); CREATE TABLE release_testing_projects(id text PRIMARY KEY, data jsonb, updated_at timestamptz)");
    const repo = new PostgresReleaseTestingRepository({ query: client.query.bind(client), withConnection: run => run(client) });
    const projects = await f.repository.listProjects(), targets = await f.repository.listTargets(), tasks = await f.repository.listCandidates();
    for (const project of projects) await repo.saveProject(project);
    tasks[1]!.owner = "";
    tasks[1]!.assignees = { ownerId: "", supportIds: [], relatedIds: [] };
    tasks[1]!.priority = tasks[31]!.priority = "P0";
    tasks.forEach((task, index) => { task.taskType = index % 3 === 0 ? "线上问题" : "版本回归"; });
    for (const task of tasks) { await repo.saveCandidate(task); await f.repository.saveCandidate(task); }
    for (const params of ["", "page=2", "view=history", "view=archived", "view=all&page=999", "view=attention&attention=blocked", "view=attention&platform=ios", "view=attention&platform=android&attention=blocked", "platform=ios&stage=test-running", "view=actionable", "unassigned=true", "unassigned=true&view=actionable", "mine=true", "stage=test-running", "platform=ios&priority=P1", "sort=priority", "sort=updated", "sort=created", "q=%25%27", `projectId=${f.project.id}`,
      "taskType=线上问题&pageSize=3&page=2", "taskType=版本回归&view=history", "taskType=线上问题&view=archived", "taskType=技术预研&page=9", "taskType=线上问题&view=attention", "taskType=版本回归&priority=P0&view=actionable", "taskType=线上问题&platform=ios", "taskType=版本回归&mine=true", "projectId=missing", "business=web", "ownerId=missing", "stage=pending-release", "q=task-0001"]) {
      const query = parseTaskQuery(new URLSearchParams(params));
      for (const [actorOwnerIds, administrator] of [[["owner-person"], true], [[], true], [["owner-person"], false], [[], false]] as const) {
        const scope = resolveTaskScope(query, projects, targets, [...actorOwnerIds], administrator);
        assert.deepEqual(await repo.queryTasks(scope), queryTaskPage(tasks, scope, projects), `${params}; admin=${administrator}; owner=${actorOwnerIds}`);
      }
    }
    assert.deepEqual((await repo.listTaskSignals()).sort((a, b) => a.id.localeCompare(b.id)), (await f.repository.listTaskSignals()).sort((a, b) => a.id.localeCompare(b.id)));
    const service = new ReleaseTestingService(repo);
    await service.moveTask(f.project.id, "task-0119", "task-0001", "before");
    const order = await repo.taskOrder(f.project.id);
    assert.equal(order[1]!.id, "task-0119");
  } finally {
    await client.query(`DROP SCHEMA ${schema} CASCADE`); client.release(); await pool.end(); await f.close();
  }
});
