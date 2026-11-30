import test from "node:test";
import assert from "node:assert/strict";
import { createLogoTextures } from "../../../frontend/features/task-header/galaxy/render/logo-textures.js";
import { GalaxyModel } from "../../../frontend/features/task-header/galaxy/model/model.js";
import { model, moduleEntries } from "../../helpers/galaxy-fixture.js";

test("host-provided images map to independent orbits without brand defaults", () => {
  const mapper = new GalaxyModel();
  const supplied = { ...model, projects: model.projects.map(project => ({ ...project, logoDataUrl: `/project-images/${project.id}.webp` })) };
  const systems = mapper.update({ model: supplied, entries: moduleEntries, scope: { kind: "all" } });
  const app = systems.find(system => system.id === "app")!;
  assert.equal(app.planets.length, 7);
  assert.equal(new Set(app.planets.map(planet => planet.radius)).size, 7);
  assert.equal(new Set(app.planets.map(planet => planet.logoUrl)).size, 7);
  assert.ok(app.planets.some(planet => planet.label === "Neewer Mic"));
  assert.ok(app.planets.every(planet => planet.logoUrl === `/project-images/${planet.action.kind === "project" ? planet.action.projectId : ""}.webp` && !planet.mark));
  assert.equal(app.planets.filter(planet => planet.ring).length, 4);
  assert.equal(new Set(app.planets.flatMap(planet => planet.ring ? [planet.ring.style] : [])).size,4);
  assert.ok(app.planets.some(planet => planet.ring && planet.radius < 1));
  assert.deepEqual(systems.flatMap(system => system.planets).filter(planet => planet.material).map(planet => planet.material).sort(), ["mineral", "verdant"]);
  for (const logoDataUrl of ["data:image/png;base64,new-image", "", "/updated.jpeg"]) {
    const next = mapper.update({ model: { ...supplied, projects: supplied.projects.map(project => ({ ...project, logoDataUrl })) }, entries: moduleEntries, scope: { kind: "all" } }).find(system => system.id === "app")!;
    for (const [index, planet] of next.planets.entries()) {
      assert.equal(planet.logoUrl, logoDataUrl || undefined);
      assert.deepEqual([planet.radius, planet.angle, planet.size], [app.planets[index]!.radius, app.planets[index]!.angle, app.planets[index]!.size]);
    }
  }
});

test("shared resources decode once; removed, replaced and disposed requests cannot repaint stale images", async () => {
  const instances: FakeImage[] = [], changed: string[] = [];
  class FakeImage {
    src = ""; decoding = ""; naturalWidth = 128; naturalHeight = 128;
    resolve!: () => void; reject!: () => void;
    promise = new Promise<void>((resolve, reject) => { this.resolve = resolve; this.reject = () => reject(new Error("decode")); });
    constructor() { instances.push(this); }
    decode() { return this.promise; }
  }
  const previous = globalThis.Image;
  globalThis.Image = FakeImage as unknown as typeof Image;
  const cache = createLogoTextures(url => changed.push(url));
  const settle = async () => { await Promise.resolve(); await Promise.resolve(); };
  try {
    cache.sync(["old", "old"]); cache.sync(["old"]); assert.equal(instances.length, 1);
    cache.sync(["new"]); instances[0]!.resolve(); await settle(); assert.deepEqual(changed, []);
    instances[1]!.resolve(); await settle(); assert.deepEqual(changed, ["new"]); assert.ok(cache.images.get("new")?.ready);
    cache.sync(["broken"]); instances[2]!.reject(); await settle(); cache.sync(["broken"]);
    assert.equal(instances.length, 3); assert.equal(cache.images.get("broken")?.ready, false);
    cache.sync(["new"]); cache.dispose(); instances[3]!.resolve(); await settle();
    assert.deepEqual(changed, ["new"]); assert.equal(cache.images.size, 0);
    cache.sync(["ignored"]); assert.equal(instances.length, 4);
  } finally { cache.dispose(); globalThis.Image = previous; }
});
