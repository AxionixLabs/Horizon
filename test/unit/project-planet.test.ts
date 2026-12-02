import assert from "node:assert/strict";
import { test } from "node:test";
import { ReleaseTestingService } from "../../src/release-testing/service.js";
import { InMemoryReleaseTestingRepository, PostgresReleaseTestingRepository } from "../../src/release-testing/repository.js";
import { observeReleaseRepository } from "../../src/release-testing/observable-repository.js";
import { PROJECT_BUSINESSES, projectCapacity } from "../../src/release-testing/project-business.js";
import { createProjectPlanet, validateProjectPlanet } from "../../src/release-testing/project-planet.js";
import { GalaxyModel } from "../../frontend/features/task-header/galaxy/model/model.js";
import { createHeaderModel } from "../../frontend/features/testing/header-model.js";
import { MODULE_PLANETS } from "../../frontend/features/task-header/galaxy/model/config.js";
import type { SqlExecutor } from "../../src/storage/database.js";

const input = (name: string, business: "app" | "web" | "productivity" = "app") => ({ name, business, owner: "QA" });

test("each system reserves capacity for its built-in module planets", async () => {
  const repo = new InMemoryReleaseTestingRepository(), service = new ReleaseTestingService(repo);
  for (const business of PROJECT_BUSINESSES) {
    for (let i = 0; i < projectCapacity(business.id); i++) await service.createProject(input(`${business.id}-${i}`, business.id));
    await assert.rejects(service.createProject(input(`${business.id}-overflow`, business.id)), /最多 10 颗行星/);
  }
  const board = await service.board();
  const systems = new GalaxyModel().update({ model: createHeaderModel(board), entries: MODULE_PLANETS.map(p => ({ id: p.moduleId, title: p.moduleId, available: true })), scope: { kind: "all" } });
  assert.ok(systems.every(system => system.planets.length === 10));
  const modules = systems.flatMap(system => system.planets).filter(p => p.action.kind === "module");
  assert.equal(modules.length, 3);
  const web = systems.find(system => system.id === "web")!;
  assert.equal(web.planets[0]!.id, "module:overtime");
  assert.equal(board.projects.filter(project => project.business === "web").length, 9);
  assert(web.planets.slice(1).every(planet => planet.size > web.planets[0]!.size && planet.radius > web.planets[0]!.radius));
  const ordinary = board.projects.filter(p => p.business === "productivity");
  assert.ok(ordinary.every(p => p.planet!.orbitRadius > .5));
  assert.equal(new Set(ordinary.map(p => p.planet!.orbitRadius)).size, 8);
});

test("the Web module does not hide or prevent reading projects already saved above the new admission limit", async () => {
  const repo = new InMemoryReleaseTestingRepository(), service = new ReleaseTestingService(repo);
  const base = await service.createProject(input("Existing"));
  await repo.deleteProject(base.id);
  for (let index = 0; index < 10; index++) {
    const id = `existing-web-${index}`, projects = await repo.listProjects();
    const record = { ...base, id, name: `Existing Web ${index}`, business: "web" as const, planet: createProjectPlanet(id, "web", projects) };
    if (index === 9) { const { planet: _planet, ...unconfigured } = record; await repo.saveProject(unconfigured); }
    else await repo.saveProject(record);
  }
  const board = await service.board();
  assert.equal(board.projects.length, 10); assert(board.projects.every(project => project.planet));
  const [web] = new GalaxyModel().update({ model: createHeaderModel(board), entries: [{ id: "overtime", title: "加班清单", available: true }], scope: { kind: "all" } });
  assert.equal(web!.planets.length, 11);
  assert.deepEqual(web!.planets.filter(planet => planet.action.kind === "project").map(planet => planet.id), board.projects.map(project => `project:${project.id}`));
  await assert.rejects(service.createProject(input("New Web", "web")), /含加班清单，最多 9 个项目/);
  await service.renameProject(board.projects[0]!.id, "Existing renamed");
  assert.equal((await service.board()).projects.length, 10);
});

test("concurrent additions across service instances cannot claim the same slot or exceed capacity", async () => {
  const repo = new InMemoryReleaseTestingRepository();
  const services = [new ReleaseTestingService(repo), new ReleaseTestingService(repo)];
  const outcomes = await Promise.allSettled(Array.from({ length: 18 }, (_, i) => services[i % 2]!.createProject(input(`Concurrent-${i}`))));
  assert.equal(outcomes.filter(r => r.status === "fulfilled").length, 10);
  const projects = await repo.listProjects();
  assert.equal(projects.length, 10);
  assert.equal(new Set(projects.map(project => project.planet!.orbitRadius)).size, 10);
});

test("a rejected target batch rolls back both targets and all implicitly created projects", async () => {
  const raw = new InMemoryReleaseTestingRepository(), repo = observeReleaseRepository(raw), service = new ReleaseTestingService(repo);
  const targets = Array.from({ length: 9 }, (_, i) => ({ id: `target-${i}`, name: `App ${i}`, platform: "ios" as const, kind: "app" as const, enabled: true }));
  await service.saveTargets(targets);
  const before = await repo.listProjects(); let notifications = 0;
  const stop = repo.changes.subscribe(() => { notifications++; });
  await assert.rejects(service.saveTargets([...targets.map(t => ({ ...t, enabled: false })), ...[9, 10].map(i => ({ ...targets[0]!, id: `target-${i}`, name: `App ${i}` }))]), /最多 10 颗行星/);
  assert.deepEqual(await repo.listTargets(), targets); assert.deepEqual(await repo.listProjects(), before); assert.equal(notifications, 0);
  await service.saveTargets([...targets, { ...targets[0]!, id: "target-9", name: "App 9" }]);
  assert.equal((await repo.listProjects()).length, 10); assert.equal(notifications, 1);
  await service.saveTargets([...(await repo.listTargets()), { ...targets[0]!, id: "android", platform: "android" }]);
  assert.equal((await repo.listProjects()).length, 10, "adding a platform to an existing project uses no new planet"); stop();
});

test("stored identity survives reload, ordering, renaming and logo changes; a deleted orbit can be reused", async () => {
  const repo = new InMemoryReleaseTestingRepository(), service = new ReleaseTestingService(repo);
  const a = await service.createProject(input("A")), b = await service.createProject(input("B")), c = await service.createProject(input("C"));
  await service.reorderProjects([c.id, a.id, b.id]);
  await service.updateProject(a.id, { name: "A renamed", logoDataUrl: null });
  const board = await new ReleaseTestingService(repo).board();
  for (const project of [a, b, c]) assert.deepEqual(board.projects.find(p => p.id === project.id)?.planet, project.planet);
  const render = () => new GalaxyModel().update({ model: createHeaderModel(board), entries: [], scope: { kind: "all" } }).flatMap(s => s.planets).find(p => p.id === `project:${a.id}`)!;
  assert.equal(render().radius, a.planet!.orbitRadius); assert.equal(render().size, a.planet!.size);
  const before = render(); board.projects.reverse(); assert.deepEqual(render(), before);
  await service.deleteProject(b.id); const d = await service.createProject(input("D"));
  assert.equal(d.planet!.orbitRadius, b.planet!.orbitRadius);
  assert.deepEqual((await repo.listProjects()).find(p => p.id === c.id)?.planet, c.planet);
});

test("moving into a full system is rejected; moving into a free one keeps appearance and avoids orbit collisions", async () => {
  const repo = new InMemoryReleaseTestingRepository(), service = new ReleaseTestingService(repo);
  const a = await service.createProject(input("Source"));
  for (let i = 0; i < projectCapacity("web"); i++) await service.createProject(input(`Web-${i}`, "web"));
  await assert.rejects(service.updateProject(a.id, { business: "web" }), /最多 10 颗行星/);
  assert.deepEqual((await repo.listProjects()).find(p => p.id === a.id), a);
  const moved = await service.updateProject(a.id, { business: "productivity" });
  assert.ok(moved.planet!.orbitRadius > .5, "the built-in planets retain their orbits");
  assert.deepEqual(moved.planet!.appearance, a.planet!.appearance); assert.deepEqual(moved.planet!.ring, a.planet!.ring);
  await service.updateProject("project-web-0", { business: "web", name: "Renamed at capacity" });
});

test("reusing a renamed project's name or a normalized slug never overwrites its saved planet", async () => {
  const repo = new InMemoryReleaseTestingRepository(), service = new ReleaseTestingService(repo);
  const original = await service.createProject(input("Project A"));
  await service.renameProject(original.id, "Renamed project");
  const reused = await service.createProject(input("Project A"));
  assert.notEqual(reused.id, original.id);
  await service.saveTargets([{ id: "new-target", name: "Project-A", platform: "ios", kind: "app", enabled: true }]);
  const projects = await repo.listProjects();
  assert.equal(projects.length, 3); assert.equal(new Set(projects.map(p => p.id)).size, 3);
  assert.equal(new Set(projects.map(p => p.planet!.orbitRadius)).size, 3);
  assert.deepEqual(projects.find(p => p.id === original.id)?.planet, original.planet);
  assert.equal(projects.find(p => p.id === original.id)?.name, "Renamed project");
  for (const id of ["module:overtime", "module:plants", "module:assets"]) {
    await assert.rejects(service.updateProject(id, { name: "Changed" }));
    await assert.rejects(service.deleteProject(id));
  }
});

test("an unconfigured project receives persistent parameters once, while supplied parameters remain authoritative", async () => {
  const repo = new InMemoryReleaseTestingRepository(), service = new ReleaseTestingService(repo);
  const a = await service.createProject(input("Configured")), b = await service.createProject(input("Unconfigured"));
  const custom = { ...a.planet!, orbitRadius: .88, size: 23, spinPeriod: 180, orbitAngle: 2.3 };
  await repo.saveProject({ ...a, planet: custom });
  delete b.planet; await repo.saveProject(b);
  const first = await service.board(), second = await new ReleaseTestingService(repo).board();
  assert.deepEqual(first.projects, second.projects); assert.deepEqual(first.projects[0]!.planet, custom);
  assert.ok(first.projects[1]!.planet); assert.deepEqual(await repo.listProjects(), first.projects);
  const fresh = createProjectPlanet("generated", "app", first.projects);
  assert.ok(first.projects.every(p => Math.abs(p.planet!.orbitRadius - fresh.orbitRadius) > .1));
});

test("PostgreSQL serializes catalog changes before reads and rolls back errors without publishing invalidations", async () => {
  const statements: string[] = []; let fail = false, signals = 0;
  const client: SqlExecutor = { async query(sql) { statements.push(sql); assert.equal(signals, 0); if (fail && sql === "COMMIT") throw new Error("commit failed"); return { rows: [], rowCount: 0, command: "", oid: 0, fields: [] }; } };
  const repo = observeReleaseRepository(new PostgresReleaseTestingRepository({ ...client, withConnection: run => run(client) }));
  repo.changes.subscribe(() => { signals++; });
  await repo.withProjectCatalogLock(async tx => { await tx.listProjects(); await tx.deleteProject("example"); });
  assert.match(statements[1]!, /pg_advisory_xact_lock/); assert.equal(statements[2], "SELECT data FROM release_testing_projects");
  assert.equal(signals, 1); assert.equal(statements.at(-1), "COMMIT");
  signals = 0; fail = true;
  await assert.rejects(repo.withProjectCatalogLock(tx => tx.deleteProject("example")), /commit failed/);
  assert.equal(signals, 0); assert.equal(statements.at(-1), "ROLLBACK");
});

test("existing projects accept editable customization, persist it on restart and reject stale edits", async () => {
  const repo = new InMemoryReleaseTestingRepository(), service = new ReleaseTestingService(repo);
  const a = await service.createProject(input("Editable"));
  const config = { ...a.planet!, size: 25, orbitRadius: 1.7, orbitAngle: 3, spinPeriod: 240, texture: 12, color: "#456789",
    appearance: { ...a.planet!.appearance, light: "#aaccee", dark: "#102030", rim: .7 }, ring: null };
  const updated = await service.updateProject(a.id, { planet: config, expectedUpdatedAt: a.updatedAt });
  assert.equal(updated.planet!.size, 25); assert.equal(updated.planet!.ring, null);
  await assert.rejects(service.updateProject(a.id, { planet: a.planet, expectedUpdatedAt: a.updatedAt }), /项目已更新/);
  const board = await new ReleaseTestingService(repo).board();
  assert.deepEqual(board.projects[0]!.planet, updated.planet);
  const planet = new GalaxyModel().update({ model: createHeaderModel(board), entries: [], scope: { kind: "all" } })[0]!.planets[0]!;
  assert.equal(planet.size, 25); assert.equal(planet.radius, 1.7); assert.equal(planet.spinPeriod, 240); assert.equal(planet.ring, undefined);
});

test("invalid customization and conflicting orbits cannot partially change the project or business", async () => {
  const repo = new InMemoryReleaseTestingRepository(), service = new ReleaseTestingService(repo);
  const a = await service.createProject(input("Editable")), b = await service.createProject(input("Neighbor"));
  const failures = [null, {}, { ...a.planet!, size: NaN }, { ...a.planet!, size: -1 }, { ...a.planet!, orbitRadius: b.planet!.orbitRadius },
    { ...a.planet!, color: "url(example)" }, { ...a.planet!, texture: .5 }, { ...a.planet!, appearance: { ...a.planet!.appearance, atmosphere: [0, 1, 999] } },
    { ...a.planet!, ring: { style: "unknown" } }, { ...a.planet!, orbitAngle: Infinity }];
  for (const planet of failures) {
    await assert.rejects(service.updateProject(a.id, { planet, name: "Should not save", expectedUpdatedAt: a.updatedAt }));
    assert.deepEqual((await repo.listProjects())[0], a);
  }
  await assert.rejects(service.updateProject(a.id, { business: "productivity", planet: a.planet, expectedUpdatedAt: a.updatedAt }), /轨道距离/);
  assert.deepEqual((await repo.listProjects())[0], a);
  const moved = await service.updateProject(a.id, { business: "productivity", planet: { ...a.planet!, orbitRadius: .78 }, expectedUpdatedAt: a.updatedAt });
  assert.equal(moved.business, "productivity"); assert.equal(moved.planet!.orbitRadius, .78);
  assert.throws(() => validateProjectPlanet({ ...moved.planet!, orbitRadius: .5 }, a.id, "productivity", [moved]), /轨道距离/);
});
