import assert from "node:assert/strict";
import { test } from "node:test";
import { GalaxyModel } from "../../../frontend/features/task-header/galaxy/model/model.js";
import { projectPoint, systemLayout } from "../../../frontend/features/task-header/galaxy/math/geometry.js";
import { model, moduleEntries } from "../../helpers/galaxy-fixture.js";
import { scenarioModel } from "../../helpers/galaxy-fixture.js";
import type { EngineInput } from "../../../frontend/features/task-header/galaxy/model/types.js";

const input = (data = model, entries = moduleEntries): EngineInput => ({ model: data, entries, scope: { kind: "all" } });
test("three business systems include intelligent service in Web and keep module navigation separate", () => {
  const systems = new GalaxyModel().update(input());
  assert.deepEqual(systems.map(system => system.id), ["app", "web", "productivity"]);
  const web = systems.find(system => system.id === "web")!;
  assert.equal(web.planets.length, 5);
  const overtime = web.planets[0]!;
  assert.deepEqual(overtime.action, { kind: "module", moduleId: "overtime" });
  assert.equal(overtime.id, "module:overtime");
  assert.equal(overtime.material, "barren");
  assert.equal(overtime.ring, undefined);
  assert.ok(systems.flatMap(system => system.planets).filter(planet => planet !== overtime).every(planet => planet.size > overtime.size));
  assert.ok(web.planets.slice(1).every(planet => planet.radius > overtime.radius));
  assert.ok(web.planets.some(planet => planet.id === "project:service"));
  for (const system of systems) {
    const ringed = system.planets.filter(planet => planet.ring);
    for (const planet of system.planets.filter(planet => planet.action.kind === "project")) {
      const config = model.projects.find(project => planet.id === `project:${project.id}`)!.planet!;
      assert.deepEqual(planet.ring, config.ring ?? undefined);
      assert.deepEqual(planet.appearance, config.appearance);
    }
    assert.equal(new Set(ringed.map(planet => planet.ring!.key)).size, ringed.length);
  }
  assert.equal(systems.flatMap(system => system.planets).length, 20);
  const app = systems.find(system => system.id === "app")!;
  assert.equal(new Set(app.planets.map(planet => planet.appearance?.id)).size, 7);
  const efficiency = systems.find(system => system.id === "productivity")!;
  assert.equal(efficiency.planets.length, 8);
  const [mineral, earth, regular] = [...efficiency.planets].sort((a, b) => a.radius - b.radius);
  assert.deepEqual(mineral!.action, { kind: "module", moduleId: "assets" });
  assert.deepEqual(earth!.action, { kind: "module", moduleId: "plants" });
  assert.ok(mineral!.size < earth!.size && earth!.size < regular!.size);
  assert.ok(mineral!.speed > earth!.speed && earth!.speed > regular!.speed);
  const outermost = efficiency.planets.reduce((a, b) => a.radius > b.radius ? a : b);
  const ratio = mineral!.speed / outermost.speed;
  assert.ok(ratio > 6 && ratio < 7);
});
test("refresh, reorder, rename and unrelated insertion preserve existing orbit slots", () => {
  const mapper = new GalaxyModel();
  const snapshot = JSON.stringify(model);
  const before = mapper.update(input()).flatMap(system => system.planets);
  const changed = structuredClone(model);
  const projects = [...changed.projects].reverse().map(project => ({ ...project, name: `更名 ${project.name}`, taskCount: 8 }));
  projects.unshift({ ...projects[0]!, id: "new-project" });
  const after = mapper.update(input({ ...changed, projects })).flatMap(system => system.planets);
  for (const old of before) {
    const next = after.find(planet => planet.id === old.id)!;
    assert.deepEqual([next.angle, next.radius, next.size, next.speed, next.texture, next.ring, next.appearance], [old.angle, old.radius, old.size, old.speed, old.texture, old.ring, old.appearance]);
  }
  assert.equal(JSON.stringify(model), snapshot);
  const removed = mapper.update(input({ ...changed, projects: projects.filter(project => project.id !== "home") })).flatMap(system => system.planets);
  assert.equal(removed.some(planet => planet.id === "project:home"), false);
  assert.equal(removed.find(planet => planet.id === "project:studio")!.angle, before.find(planet => planet.id === "project:studio")!.angle);
});
test("missing module registrations are absent; registered inaccessible modules stay disabled", () => {
  assert.equal(new GalaxyModel().update(input(model, [])).flatMap(system => system.planets).filter(planet => planet.action.kind === "module").length, 0);
  const planets = new GalaxyModel().update(input(model, moduleEntries.map(entry => ({ ...entry, available: false })))).flatMap(system => system.planets);
  assert.equal(planets.filter(planet => planet.action.kind === "module" && !planet.available).length, 3);
});
test("adding a built-in module preserves every saved project, including catalogs above the current admission limit", () => {
  for (const scenario of ["default", "empty", "single", "many"] as const) {
    const data = scenarioModel(scenario), systems = new GalaxyModel().update(input(data));
    const projects = systems.flatMap(system => system.planets).filter(planet => planet.action.kind !== "module");
    const visible = data.projects.length;
    assert.equal(projects.length, visible);
    assert.equal(new Set(projects.map(planet => planet.id)).size, visible);
    if (scenario === "many") assert.equal(data.projects.length, 100, "rendering never truncates the saved project catalog");
    for (const system of systems) {
      assert.equal(new Set(system.planets.map(planet => planet.radius)).size, system.planets.length, `${scenario}/${system.id}: each planet owns its orbit`);
      assert.equal(system.rings.length, system.planets.length);
    }
    for (const system of systems) for (const width of [358, 1500, 2436]) {
      const layout = systemLayout(system, width, 600);
      assert.ok(Number.isFinite(layout.scale) && layout.scale > 0);
      for (const planet of system.planets) {
        const point = projectPoint(system, planet.angle, planet.radius);
        assert.ok(Number.isFinite(point.x) && Number.isFinite(point.y) && point.perspective > 0);
        assert.ok(planet.texture >= 0 && planet.texture < 20);
      }
    }
  }
});
