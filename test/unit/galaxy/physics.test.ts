import { dragOrientation, neutralOrientation } from "../../../frontend/features/task-header/galaxy/math/quaternion.js";
import assert from "node:assert/strict";
import { test } from "node:test";
import { lightDepth, orbitalSpeed, sampleKeplerOrbit } from "../../../frontend/features/task-header/galaxy/math/orbital-physics.js";
import { phaseIndex, PHASE_COUNT } from "../../../frontend/features/task-header/galaxy/render/planet-lighting.js";
import { comet } from "../../../frontend/features/task-header/galaxy/effects/comet.js";
import { CORONA_RADIUS, coronaProfile } from "../../../frontend/features/task-header/galaxy/effects/corona-profile.js";
import { GalaxyModel } from "../../../frontend/features/task-header/galaxy/model/model.js";
import { model, moduleEntries } from "../../helpers/galaxy-fixture.js";
import { beltOrbit } from "../../../frontend/features/task-header/galaxy/effects/asteroid-belt.js";
import type { EffectFrame } from "../../../frontend/features/task-header/galaxy/effects/types.js";
import { createProjection } from "../../../frontend/features/task-header/galaxy/math/geometry.js";
import { SYSTEM_STYLES } from "../../../frontend/features/task-header/galaxy/model/config.js";

const point = () => ({ x: 0, y: 0, vx: 0, vy: 0, distance: 0, mean: 0 });
const near = (a: number, b: number, tolerance = 1e-9) => assert.ok(Math.abs(a - b) < tolerance, `${a} != ${b}`);

test("circular periods obey Kepler's third law and stellar mass determines the time scale", () => {
  for (const r of [.38, .5, .92, 1.2, 2.08]) {
    const period = 2 * Math.PI / orbitalSpeed(r, .76), reference = 2 * Math.PI / orbitalSpeed(1, .76);
    near(period ** 2 / reference ** 2, r ** 3);
  }
  near(orbitalSpeed(1, 4) / orbitalSpeed(1, 1), 2);
});

test("all 20 planets have unique periods and share one Kepler invariant across stars", () => {
  const mapper = new GalaxyModel();
  const systems = mapper.update({ model, entries: moduleEntries, scope: { kind: "all" } });
  const periods: number[] = [];
  for (const system of systems) {
    const mass = SYSTEM_STYLES[system.id].stellarMass;
    const ordered = [...system.planets].sort((a,b) => a.radius-b.radius);
    for (const [index, planet] of ordered.entries()) {
      const period = 2*Math.PI/planet.speed;
      periods.push(period);
      near(period**2 * mass / planet.radius**3, (2*Math.PI/.04)**2, 1e-8);
      if (index) assert.ok(planet.speed < ordered[index-1]!.speed);
    }
  }
  assert.equal(periods.length, 20);
  assert.equal(new Set(periods.map(value => value.toFixed(6))).size, 20);
});

test("corona families have distinct bounded geometries anchored beneath the stellar surface", () => {
  const profiles = ["app", "web", "productivity"].map(id => coronaProfile(id, 913));
  assert.equal(new Set(profiles.map(profile => profile.family)).size, 3);
  assert.equal(new Set(profiles.map(profile => profile.paths.length)).size, 3);
  for (const [index, profile] of profiles.entries()) {
    assert.deepEqual(profile, coronaProfile(["app", "web", "productivity"][index]!, 913));
    for (const path of profile.paths) {
      assert.ok(Math.hypot(path.points[0]!,path.points[1]!) < CORONA_RADIUS);
      for (let i=0;i<path.points.length;i+=2) assert.ok(Math.hypot(path.points[i]!,path.points[i+1]!) < 120);
      const end = Math.hypot(path.points.at(-2)!,path.points.at(-1)!);
      assert.ok(profile.family === "magnetic-arcs" ? end < CORONA_RADIUS : end > CORONA_RADIUS);
    }
  }
});

test("illumination presents night on the near side and daylight on the far side", () => {
  assert.ok(lightDepth(1, .38) < -.9); assert.ok(lightDepth(-1, .38) > .9);
  near(lightDepth(0, .38), 0); near(lightDepth(1, 1), 0);
  assert.equal(phaseIndex(-1), 0); assert.equal(phaseIndex(1), PHASE_COUNT - 1);
  assert.equal(phaseIndex(0), (PHASE_COUNT - 1) / 2);
});

test("comet conserves orbital energy and angular momentum and speeds up at periapsis", () => {
  const p = point(), e = .76, angularMomentum = Math.sqrt(1 - e * e);
  for (let mean = -Math.PI; mean <= Math.PI; mean += .05) {
    sampleKeplerOrbit(mean, e, p);
    near(Math.hypot(p.x, p.y), p.distance);
    near((p.vx ** 2 + p.vy ** 2) / 2 - 1 / p.distance, -.5);
    near(p.x * p.vy - p.y * p.vx, angularMomentum);
  }
  const peri = sampleKeplerOrbit(0, e, point()), apo = sampleKeplerOrbit(Math.PI, e, point());
  assert.ok(Math.hypot(peri.vx, peri.vy) > Math.hypot(apo.vx, apo.vy) * 7);
});

function cometFrame(time: number, budget = 48, reducedMotion = false) {
  const lines: number[][] = [], origins: number[][] = []; let count = 0, fills = 0, x = 0, y = 0;
  const frame: EffectFrame = { time, delta: .03, reducedMotion, quality: "normal", width: 600, height: 320, scale: 1,
    star: { x: 300, y: 160, radius: 12, color: [200, 200, 200] }, bodies: [],
    orbits: [], projectOrbit: createProjection(SYSTEM_STYLES.app),
    events: time >= 0 && time < 8 ? [{ kind: "comet", systemId: "app", startTime: 0, age: time, duration: 8, seed: 100, angle: -.42 }] : [],
    takeBudget(requested) { count = Math.min(budget, requested); return count; },
    context: { translate: (a: number, b: number) => origins.push([a, b]), beginPath() {}, rect() {}, clip() {}, quadraticCurveTo(_cx:number,_cy:number,a:number,b:number) { lines.push([x,y,a,b]); },
      moveTo(a: number, b: number) { x = a; y = b; }, lineTo: (a: number, b: number) => lines.push([x, y, a, b]), stroke() {}, arc() {}, fill() { fills++; },
    } as unknown as CanvasRenderingContext2D,
  };
  return { frame, lines, origins, get claimed() { return count; }, get fills() { return fills; } };
}

test("managed comet retains its anti-stellar ion tail across camera rotation and deterministic replay", () => {
  const effect = comet.create("app", 0), first = cometFrame(4);
  effect.render(first.frame);
  assert.equal(first.lines.length + first.fills, first.claimed);
  assert.ok(first.claimed <= 24);
  const [ox, oy] = first.origins[0]!, [, , tx, ty] = first.lines[0]!;
  near(tx! * (oy! - 160) - ty! * (ox! - 300), 0);
  assert.ok(tx! * (ox! - 300) + ty! * (oy! - 160) > 0);
  for (const t of [4, 4, 4]) {
    const next = cometFrame(t); effect.render(next.frame); assert.deepEqual(next.lines, first.lines);
  }
  const rotated = cometFrame(4);
  rotated.frame.projectOrbit = createProjection(SYSTEM_STYLES.app, dragOrientation(neutralOrientation(), 60, 30)); effect.render(rotated.frame);
  assert.notDeepEqual(rotated.origins, first.origins);
  const [rx, ry] = rotated.origins[0]!, [, , rtx, rty] = rotated.lines[0]!;
  near(rtx! * (ry! - 160) - rty! * (rx! - 300), 0);
});

test("comet is absent between visits and in reduced motion; depleted budgets never overflow", () => {
  const effect = comet.create("app", 0);
  for (const f of [cometFrame(-1), cometFrame(40), cometFrame(4, 48, true)]) {
    effect.render(f.frame); assert.equal(f.claimed, 0); assert.equal(f.lines.length + f.fills, 0);
  }
  for (const budget of [0, 1, 2, 3, 4, 7, 10]) {
    const f = cometFrame(4, budget); effect.render(f.frame);
    assert.ok(f.lines.length + f.fills <= budget);
  }
});

test("asteroid belts occupy a free interval and disappear when no usable gap remains", () => {
  for (const radii of [[.38, .5, .64, .78, .92, 1.06, 1.2, 1.34], [.5, .77, 1.06, 1.33]]) {
    const belt = beltOrbit(radii); assert.ok(belt.center > 0);
    for (const radius of radii) assert.ok(Math.abs(radius - belt.center) > belt.spread);
    assert.deepEqual(beltOrbit([...radii]), belt);
  }
  for (const radii of [[], [.5], [.5, .55], [.8, .85, .9, .95, 1]]) assert.equal(beltOrbit(radii).center, 0);
});
