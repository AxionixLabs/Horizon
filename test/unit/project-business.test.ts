import assert from "node:assert/strict";
import { it } from "node:test";
import { readFile } from "node:fs/promises";
import { InMemoryReleaseTestingRepository, PostgresReleaseTestingRepository } from "../../src/release-testing/repository.js";
import { ReleaseTestingService } from "../../src/release-testing/service.js";
import type { DeliveryProject } from "../../src/release-testing/types.js";
import { PROJECT_BUSINESSES, isProjectBusiness, type ProjectBusiness } from "../../src/release-testing/project-business.js";
import { PROJECT_BUSINESS_MIGRATION, type SqlExecutor } from "../../src/storage/database.js";

it("exposes only App, Web and productivity businesses while AI remains a target platform", () => {
  assert.deepEqual(PROJECT_BUSINESSES.map(item => item.id), ["app", "web", "productivity"]);
  for (const value of ["ai", "community"]) assert.equal(isProjectBusiness(value), false);
});

it("reads legacy projects as App in both stores and persists future business changes", async () => {
  const memory = new InMemoryReleaseTestingRepository();
  const service = new ReleaseTestingService(memory);
  const project = await service.createProject({ name: "Existing", owner: "owner" });
  const { business: _business, ...legacy } = project;
  await memory.saveProject(legacy as DeliveryProject);
  const postgres = new PostgresReleaseTestingRepository({ query: async () => ({ rows: [{ data: legacy }] }) } as unknown as SqlExecutor);
  for (const repository of [memory, postgres]) assert.equal((await repository.listProjects())[0]?.business, "app");
  await service.updateProject(project.id, { business: "web" });
  assert.equal((await new ReleaseTestingService(memory).board()).projects[0]?.business, "web");
  const sql = await readFile("deploy/sql/project-business.sql", "utf8");
  assert.ok(sql.replace(/\r\n/g, "\n").includes(PROJECT_BUSINESS_MIGRATION.sql.trim()));
});

it("keeps all three businesses independent of target kind, task progress and project ordering", async () => {
  const repository = new InMemoryReleaseTestingRepository();
  const service = new ReleaseTestingService(repository);
  await service.saveTargets([{ id: "windows", name: "Home", kind: "pc", platform: "windows", enabled: true }]);
  const project = (await service.board()).projects[0]!;
  assert.equal(project.business, "app");
  const task = await service.createCandidate({ projectId: project.id, title: "Task", owner: "tester", linkedTargets: project.targets });
  for (const business of PROJECT_BUSINESSES) {
    await service.updateProject(project.id, { business: business.id });
    await service.saveTargets(await repository.listTargets());
    assert.equal((await service.reorderProjects([project.id]))[0]?.business, business.id);
    assert.deepEqual(await repository.findCandidate(task.id), task);
  }
  await service.renameProject(project.id, "Home renamed");
  await service.saveTargets([...(await repository.listTargets()), { id: "ios", name: "Home", kind: "app", platform: "ios", enabled: true }, { id: "new-ai", name: "Assistant", kind: "ai", platform: "ai", enabled: true }], "web");
  const projects = (await service.board()).projects;
  assert.equal(projects.find(item => item.id === project.id)?.business, "productivity");
  assert.equal(projects.find(item => item.name === "Assistant")?.business, "web");
  const before = await repository.listTargets();
  await assert.rejects(service.saveTargets([], "invalid" as ProjectBusiness), /业务分类无效/);
  assert.deepEqual(await repository.listTargets(), before);
  await assert.rejects(service.createProject({ name: "Invalid", owner: "owner", business: null as unknown as ProjectBusiness }), /业务分类无效/);
  await assert.rejects(service.updateProject(project.id, { business: "invalid" as ProjectBusiness }), /业务分类无效/);
  assert.equal((await repository.listProjects()).find(item => item.id === project.id)?.business, "productivity");
});
