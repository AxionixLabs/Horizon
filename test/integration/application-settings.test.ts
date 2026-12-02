import assert from "node:assert/strict";
import { it } from "node:test";
import { releaseFlowHttp } from "../helpers/release-flow-http.js";
import { createHeaderModel } from "../../frontend/features/testing/header-model.js";
import { GalaxyModel } from "../../frontend/features/task-header/galaxy/model/model.js";
import { ReleaseTestingService } from "../../src/release-testing/service.js";
import { loadReleaseTestingConfig } from "../../src/release-testing/config.js";
import { storedApplicationSettings, type ApplicationSettings } from "../../src/release-testing/application-settings.js";
import type { DeliveryProject, WorkflowBoard } from "../../src/release-testing/types.js";
import type { TaskWorkspaceBoard } from "../../src/release-testing/task-catalog.js";

it("keeps existing links, edits each application independently and resolves owners without changing task assignment", async () => {
  const f = await releaseFlowHttp();
  try {
    const projects: DeliveryProject[] = [];
    for (const name of ["Framix", "DeviceMesh"]) projects.push(await f.json<DeliveryProject>("/api/v1/management/projects", "POST", { name, owner: "负责人", business: "productivity" }, "root", 201));
    const options = loadReleaseTestingConfig({ GALAXY_PROJECT_LINKS_JSON: JSON.stringify({ framix: "https://example.test/framix", devicemesh: "http://192.168.2.85/" }) });
    let settings = (await new ReleaseTestingService(f.repository, options).board()).applicationSettings!;
    assert.equal(settings.projectUrls[projects[0]!.id], "https://example.test/framix");
    assert.deepEqual(settings.projectOwnerIds, {});
    settings = await f.json<ApplicationSettings>("/api/v1/management/application-settings", "PATCH", { kind: "project", revision: settings.revision, projectId: projects[0]!.id, ownerId: "owner-person", url: "" });
    settings = await f.json<ApplicationSettings>("/api/v1/management/application-settings", "PATCH", { kind: "supernova", name: " 星云工具 ", revision: settings.revision, url: "https://example.test/nova" });
    settings = await f.json<ApplicationSettings>("/api/v1/management/application-settings", "PATCH", { kind: "black-hole", name: "引力网关", revision: settings.revision, url: settings.blackHoleUrl });
    assert.equal(settings.projectUrls[projects[1]!.id], "http://192.168.2.85/");
    assert.equal(settings.projectOwnerIds[projects[0]!.id], "owner-person");
    assert.equal(settings.blackHoleUrl, "https://api.appserverx.com/");
    await f.json(`/api/v1/management/projects/${projects[0]!.id}`, "PATCH", { name: "新名称" });
    const board = await new ReleaseTestingService(f.repository, options).board();
    assert.deepEqual(board.applicationSettings, settings, "rename/restart must not restore cleared addresses");
    const model = createHeaderModel(board), project = model.projects.find(project => project.id === projects[0]!.id)!;
    assert.equal(model.blackHoleName, "引力网关"); assert.equal(model.supernovaName, "星云工具");
    assert.equal(project.application?.ownerName, "负责人");
    assert.equal(project.application?.recentTask, undefined);
    assert.equal(project.launchUrl, "");
    const scene = new GalaxyModel().update({ model, scope: { kind: "all" }, entries: [] });
    assert(scene.find(system => system.id === "productivity")!.planets.every(planet => planet.action.kind === "external"));
    assert(scene.find(system => system.id === "app")!.planets.every(planet => planet.action.kind === "project"));
    const people = await f.repository.listPersonnel(); people[0]!.enabled = false; await f.repository.savePersonnel(people);
    const refreshed = await new ReleaseTestingService(f.repository).board();
    assert.equal(createHeaderModel(refreshed).projects.find(project => project.id === projects[0]!.id)!.application?.ownerName, "", "disabled staff are not presented as current owners");
    const { projectOwnerIds: _, blackHoleName: _hole, supernovaName: _nova, ...old } = settings;
    assert.deepEqual(storedApplicationSettings(old as ApplicationSettings), { ...old, projectOwnerIds: {}, blackHoleName: "AppServerX", supernovaName: "ProxyMind" }, "existing persisted links gain default names without changing addresses");
  } finally { await f.close(); }
});

it("validates permission, person, project and destination; stale/concurrent saves cannot overwrite another entry", async () => {
  const f = await releaseFlowHttp();
  try {
    const project = await f.json<DeliveryProject>("/api/v1/management/projects", "POST", { name: "效能工具", owner: "负责人", business: "productivity" }, "root", 201);
    const initial = (await f.json<WorkflowBoard>("/api/v1/management/board")).applicationSettings!;
    const patch = { kind: "project", revision: initial.revision, projectId: project.id, url: "https://example.test/", ownerId: "owner-person" };
    const save = (value: unknown, actor = "root", status = 400) => f.json<ApplicationSettings>("/api/v1/management/application-settings", "PATCH", value, actor, status);
    await save(patch, "admin", 403); await save(patch, "member", 403);
    for (const url of ["javascript:alert(1)", "data:text/html,test", "/relative", "//host.test", "https://user:secret@example.test/", "https://example.test/\nother", 42, "https://example.test/" + "x".repeat(2048)]) await save({ ...patch, url });
    for (const change of [{ ownerId: "unknown" }, { ownerId: [] }, { projectId: "missing" }, { projectId: f.project.id }, { description: "unwanted editable content" }, { revision: -1 }]) await save({ ...patch, ...change });
    await save({ kind: "black-hole", name: "名称", revision: initial.revision, url: "", ownerId: "owner-person" });
    for (const kind of ["black-hole", "supernova"]) {
      const named = { kind, name: "名称", revision: initial.revision, url: "" };
      for (const actor of ["admin", "member"]) await save(named, actor, 403);
      for (const name of [undefined, null, 42, "", "   ", "a".repeat(41), "多行\n名称", "控制\u0000符"]) await save({ ...named, name });
    }
    assert.deepEqual(await f.repository.getApplicationSettings(), initial);
    const updated = await save({ ...patch, url: " https://example.test/ " }, "root", 200);
    await save({ ...patch, url: "https://stale.test/" });
    assert.deepEqual(await f.repository.getApplicationSettings(), updated);
    const concurrent = await Promise.all([
      f.raw("/api/v1/management/application-settings", "PATCH", { kind: "black-hole", name: "引力工具", revision: updated.revision, url: "" }),
      f.raw("/api/v1/management/application-settings", "PATCH", { kind: "supernova", name: "星云工具", revision: updated.revision, url: "" }),
    ]);
    assert.deepEqual(concurrent.map(response => response.status).sort(), [200, 400]);
    const latest = await f.repository.getApplicationSettings();
    assert.equal(latest.projectOwnerIds[project.id], "owner-person");
    assert.equal(latest.projectUrls[project.id], "https://example.test/");
    const people = await f.repository.listPersonnel(); people[0]!.enabled = false; await f.repository.savePersonnel(people);
    await save({ ...patch, revision: latest.revision });
    await save({ ...patch, revision: latest.revision, ownerId: "" }, "root", 200);
  } finally { await f.close(); }
});

it("projects only the latest nonarchived task per application, independently of page filters, and updates after changes or deletion", async () => {
  const f = await releaseFlowHttp();
  try {
    const a = await f.json<DeliveryProject>("/api/v1/management/projects", "POST", { name: "应用 A", owner: "负责人", business: "productivity" }, "root", 201);
    const b = await f.json<DeliveryProject>("/api/v1/management/projects", "POST", { name: "应用 B", owner: "负责人", business: "productivity" }, "root", 201);
    const template = await f.create(undefined, "普通 App 任务");
    for (const [id, projectId, title, updatedAt, archivedAt] of [
      ["a-older", a.id, "较早任务", "2026-12-01T10:00:00.000Z", undefined],
      ["a-latest", a.id, "最近开发任务", "2026-12-02T10:00:00.000Z", undefined],
      ["a-archived", a.id, "归档任务", "2026-12-03T10:00:00.000Z", "2026-12-03T10:00:00.000Z"],
      ["b-latest", b.id, "另一项目任务", "2026-12-04T10:00:00.000Z", undefined],
    ] as const) await f.repository.saveCandidate({ ...template, id, projectId, title, updatedAt, archivedAt, requirement: { source: "text", summary: "正文不应进入悬浮投影" } });
    const board = await f.json<TaskWorkspaceBoard>(`/api/v1/management/board?projectId=${f.project.id}&q=不存在&pageSize=1&view=archived`, "GET", undefined, "member");
    assert.equal(board.candidates.length, 0);
    assert.deepEqual(board.applicationTasks?.map(task => task.title).sort(), ["最近开发任务", "另一项目任务"].sort());
    assert(board.applicationTasks?.every(task => Object.keys(task).sort().join(",") === "id,projectId,title,updatedAt"));
    assert.equal(createHeaderModel(board, board.taskOverview).projects.find(project => project.id === a.id)?.application?.recentTask?.title, "最近开发任务");
    const old = (await f.repository.findCandidate("a-older"))!; old.title = "刚更新的任务"; old.updatedAt = "2026-12-05T10:00:00.000Z"; await f.repository.saveCandidate(old);
    assert.equal((await new ReleaseTestingService(f.repository).workspace()).applicationTasks?.find(task => task.projectId === a.id)?.title, "刚更新的任务");
    await f.repository.deleteCandidate(old.id);
    assert.equal((await new ReleaseTestingService(f.repository).workspace()).applicationTasks?.find(task => task.projectId === a.id)?.id, "a-latest");
    await f.repository.deleteCandidate("a-latest");
    assert.equal((await new ReleaseTestingService(f.repository).workspace()).applicationTasks?.find(task => task.projectId === a.id), undefined);
  } finally { await f.close(); }
});

it("configures built-in application owners and explicit task sources without changing destinations or access", async () => {
  const f = await releaseFlowHttp();
  try {
    const project = await f.json<DeliveryProject>("/api/v1/management/projects", "POST", { name: "植物养护开发", owner: "负责人", business: "productivity" }, "root", 201);
    const template = await f.create();
    await f.repository.saveCandidate({ ...template, id: "plants-work", projectId: project.id, title: "完成养护记录交互", updatedAt: "2026-12-02T12:00:00.000Z" });
    const initial = (await f.json<WorkflowBoard>("/api/v1/management/board")).applicationSettings!;
    const change = { kind: "module", moduleId: "plants", revision: initial.revision, ownerId: "owner-person", projectId: project.id };
    for (const actor of ["admin", "member"]) await f.json("/api/v1/management/application-settings", "PATCH", change, actor, 403);
    for (const invalid of [{ moduleId: "settings" }, { moduleId: "overtime" }, { ownerId: "unknown" }, { projectId: f.project.id }, { url: "https://override.test" }, { projectId: null }]) {
      await f.json("/api/v1/management/application-settings", "PATCH", { ...change, ...invalid }, "root", 400);
    }
    let settings = await f.json<ApplicationSettings>("/api/v1/management/application-settings", "PATCH", change);
    settings = await f.json<ApplicationSettings>("/api/v1/management/application-settings", "PATCH", { ...change, moduleId: "assets", projectId: "", revision: settings.revision });
    assert.deepEqual(settings.projectUrls, initial.projectUrls);
    assert.deepEqual(settings.projectOwnerIds, initial.projectOwnerIds);
    await f.json(`/api/v1/management/projects/${project.id}`, "PATCH", { name: "更名后的养护项目" });
    const board = await new ReleaseTestingService(f.repository).workspace();
    const model = createHeaderModel(board);
    assert.deepEqual(model.moduleApplications?.plants, { ownerName: "负责人", recentTask: { title: "完成养护记录交互", updatedAt: "2026-12-02T12:00:00.000Z" } });
    assert.deepEqual(model.moduleApplications?.assets, { ownerName: "负责人" });
    const planets = new GalaxyModel().update({ model, scope: { kind: "all" }, entries: [{ id: "plants", title: "植间来信", available: false }, { id: "assets", title: "资产管理", available: true }] }).flatMap(system => system.planets);
    const plants = planets.find(planet => planet.id === "module:plants")!;
    assert.deepEqual(plants.action, { kind: "module", moduleId: "plants" });
    assert.equal(plants.available, false, "assigning an owner never grants application access");
    assert.equal(plants.application?.recentTask?.title, "完成养护记录交互");
    assert.equal(planets.find(planet => planet.id === "module:assets")?.application?.ownerName, "负责人");
    const people = await f.repository.listPersonnel(); people[0]!.enabled = false; await f.repository.savePersonnel(people);
    await f.repository.saveProject({ ...project, business: "app" });
    const refreshed = createHeaderModel(await new ReleaseTestingService(f.repository).workspace());
    assert.deepEqual(refreshed.moduleApplications?.plants, { ownerName: "" }, "unavailable people and task sources are not guessed or reused");
    await f.json("/api/v1/management/application-settings", "PATCH", { ...change, revision: settings.revision }, "root", 400);
    const cleared = await f.json<ApplicationSettings>("/api/v1/management/application-settings", "PATCH", { ...change, projectId: "", ownerId: "", revision: settings.revision });
    assert.deepEqual(cleared.modules.plants, { projectId: "", ownerId: "" });
  } finally { await f.close(); }
});
