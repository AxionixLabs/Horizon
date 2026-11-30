import assert from "node:assert/strict";
import { test } from "node:test";
import { createProjection, systemLayout } from "../../../frontend/features/task-header/galaxy/math/geometry.js";
import { PLANET_EFFECT_EXTENT, SYSTEM_STYLES } from "../../../frontend/features/task-header/galaxy/model/config.js";
import { cameraZoom } from "../../../frontend/features/task-header/galaxy/math/orientation.js";
import { neutralOrientation, normalizeOrientation, orientationDistance, axisAngle, turn, trackballRotation, interpolate } from "../../../frontend/features/task-header/galaxy/math/quaternion.js";
import { GalaxyModel } from "../../../frontend/features/task-header/galaxy/model/model.js";
import { model, moduleEntries } from "../../helpers/galaxy-fixture.js";
import { ringOrientation } from "../../../frontend/features/task-header/galaxy/math/ring-orientation.js";

const system = { ...SYSTEM_STYLES.app, id: "app" as const, name: "App", rings: [1], planets: [] };
const point = () => ({ x: 0, y: 0, depth: 0, perspective: 1 });
test("neutral camera preserves the original orbit, perspective and depth", () => {
  const project = createProjection(system);
  for (let angle = 0; angle < Math.PI * 2; angle += .1) {
    const p = project(angle, 1.2, point()), sin = Math.sin(angle), perspective = 1 / (1 - sin * system.perspective);
    const x = Math.cos(angle) * system.radius * 1.2, y = sin * system.radius * 1.2 * system.flatten;
    assert.ok(Math.abs(p.x - (x * Math.cos(system.tilt) - y * Math.sin(system.tilt)) * perspective) < 1e-9);
    assert.ok(Math.abs(p.y - (x * Math.sin(system.tilt) + y * Math.cos(system.tilt)) * perspective) < 1e-9);
    assert.ok(Math.abs(p.depth - sin) < 1e-9);
  }
});

test("trackball follows the pointer and repeated complete rotations have no pole or drift", () => {
  const origin = neutralOrientation(), p = createProjection(system)(Math.PI / 2, 1, point());
  const right = createProjection(system, trackballRotation(origin, 0, 0, 30, 0, { x: 0, y: 0, radius: 180 }))(Math.PI / 2, 1, point());
  const down = createProjection(system, trackballRotation(origin, 0, 0, 0, 30, { x: 0, y: 0, radius: 180 }))(Math.PI / 2, 1, point());
  assert.ok(right.x > p.x); assert.ok(down.y > p.y);
  for (const axis of [[1,0,0], [0,1,0], [0,0,1]]) {
    let pose = origin;
    for (let i = 0; i < 1440; i++) pose = turn(pose, axisAngle(axis[0]!,axis[1]!,axis[2]!, Math.PI/180));
    assert.ok(orientationDistance(pose, origin) < 1e-10);
    assert.ok(Math.abs(Math.hypot(pose.x,pose.y,pose.z,pose.w)-1) < 1e-10);
  }
  const bad = normalizeOrientation({ x: NaN, y: 1, z: 0, w: 0, zoom: Infinity });
  assert.deepEqual(bad, origin);
  const opposite = { ...origin, w: -1 }; assert.deepEqual(interpolate(origin, opposite, .5), origin);
});

test("full sphere rotation preserves rigid distances, changes front/back and shares the ring camera", () => {
  for (const axis of [[1,0,0], [0,1,0], [1,2,3]]) for (let a = -Math.PI*2; a < Math.PI*2; a += .17) {
    const pose = turn(neutralOrientation(), axisAngle(axis[0]!,axis[1]!,axis[2]!,a)), project = createProjection(system, pose);
    for (let angle = 0; angle < Math.PI*2; angle += .3) {
      const p = project(angle, 1, point()), x = p.x/p.perspective/system.radius, y = p.y/p.perspective/system.radius, z = p.depth*project.depthScale;
      assert.ok(Math.abs(x*x+y*y+z*z-1) < 1e-8);
      assert.ok(Number.isFinite(p.perspective) && p.perspective > .5);
    }
  }
  const upsideDown = turn(neutralOrientation(), axisAngle(1,0,0,Math.PI));
  assert.ok(createProjection(system,upsideDown).planeFlatten < 0);
  assert.ok(ringOrientation(undefined,upsideDown).flatten < 0);
  assert.ok(createProjection(system,upsideDown)(Math.PI/2,1,point()).depth < 0);
});

test("all camera elevations and azimuths keep complete orbits in desktop/mobile viewports", () => {
  const systems = new GalaxyModel().update({ model, entries: moduleEntries, scope: { kind: "all" } });
  for (const [width, height] of [[1780, 600], [3716, 600], [892, 540], [350, 640]]) for (const system of systems) {
    const layout = systemLayout(system, width!, height!, false);
    for (const yaw of [-Math.PI, -.7, 0, .7, Math.PI]) for (const elevation of [-Math.PI, -Math.PI/2, 0, .7, Math.PI/2, Math.PI]) {
      const pose = turn(turn(neutralOrientation(), axisAngle(0,1,0,yaw)), axisAngle(1,0,0,elevation));
      const zoom = cameraZoom(system, pose, { ...layout, width: width!, height: height! }), scale = layout.scale * zoom;
      assert.ok(zoom > .2 && zoom <= 1);
      const project = createProjection(system, pose);
      for (const planet of system.planets) {
        const ring = ringOrientation(planet.ring, pose), c = Math.cos(ring.tilt), s = Math.sin(ring.tilt);
        for (let a = 0; a < Math.PI * 2; a += .037) {
          const p = project(a, planet.radius, point()), r = planet.size * scale * p.perspective;
          const ex = r * Math.max(PLANET_EFFECT_EXTENT, planet.ring ? 2.2 * Math.hypot(c, ring.flatten * s) : 1);
          const ey = r * Math.max(PLANET_EFFECT_EXTENT, planet.ring ? 2.2 * Math.hypot(s, ring.flatten * c) : 1);
          const x = layout.x + p.x * scale, y = layout.y + p.y * scale;
          assert.ok(x - ex >= 0 && x + ex <= width! && y - ey >= 0 && y + ey <= height!, `${width}/${system.id}/${planet.id}/${yaw}/${elevation}`);
        }
      }
    }
  }
});
