import assert from "node:assert/strict";
import { test } from "node:test";
import { GalaxyModel } from "../../../frontend/features/task-header/galaxy/model/model.js";
import { model, moduleEntries } from "../../helpers/galaxy-fixture.js";
import { sampleStorm, STORM_TRAVEL, auroraEnvelope, windEnvelope } from "../../../frontend/features/task-header/galaxy/effects/storm-timeline.js";
import { streamEnergy, stormProfile } from "../../../frontend/features/task-header/galaxy/effects/storm-profile.js";
import type { EffectBody } from "../../../frontend/features/task-header/galaxy/effects/types.js";

const body = (id: string, pendingSignatureCount = 1): EffectBody => ({ id, pendingSignatureCount, x: 60, y: 80, radius: 10, depth: 0, orbitAngle: 0, orbitRadius: 1, orbitSpeed: .1, magneticTilt: 0 });
test("only the explicit pending-signature projection activates project planets", () => {
  const mapper = new GalaxyModel(), scope = { kind: "all" as const }, entries = moduleEntries;
  const initial = mapper.update({ model, scope, entries }).flatMap(system => system.planets);
  assert.deepEqual(initial.filter(p => p.pendingSignatureCount).map(p => p.id), ["project:home", "project:q7"]);
  for (const count of [undefined, -1, NaN, Infinity, 1.5, 0, 1, 50]) {
    const updated = mapper.update({ model: { ...model, projects: model.projects.map(p => ({ ...p, pendingSignatureCount: count })) }, scope, entries }).flatMap(system => system.planets);
    for (const p of updated) {
      assert.equal(p.pendingSignatureCount, p.action.kind === "module" || count !== 1 && count !== 50 ? 0 : Math.min(p.taskCount, count));
      const old = initial.find(item => item.id === p.id)!;
      assert.deepEqual([p.angle, p.radius, p.size], [old.angle, old.radius, old.size]);
    }
  }
});
test("wind stays continuous during the active window, aurora follows arrival and both fade at its end", () => {
  for (const duration of [5,7.3,10]) {
    assert.equal(auroraEnvelope(0,duration),0); assert.equal(auroraEnvelope(STORM_TRAVEL,duration),0);
    for (let t=1.8;t<duration-1.1;t+=.2) {
      assert.ok(windEnvelope(t,duration)>.99); assert.ok(auroraEnvelope(t,duration)>.99);
    }
    assert.equal(windEnvelope(duration,duration),0); assert.equal(auroraEnvelope(duration,duration),0);
  }
});
test("plasma energy changes smoothly, stays bounded and differs by lane and stellar family", () => {
  const profiles=["app","web","productivity"].map(stormProfile);
  assert.equal(new Set(profiles.map(p=>p.kind)).size,3);
  assert.equal(new Set(profiles.map(p=>p.aurora.flat().join())).size,3);
  const lanes=new Set<string>();
  for(let lane=0;lane<12;lane++) {
    const samples=[];let previous=streamEnergy(0,72,lane);
    for(let i=0;i<1000;i++) {
      const energy=streamEnergy(i/100,72,lane);assert.ok(energy>=.25&&energy<=1);
      assert.ok(Math.abs(energy-previous)<.02);previous=energy;samples.push(energy);
    }
    assert.ok(Math.max(...samples)-Math.min(...samples)>.25);lanes.add(samples.join());
  }
  assert.equal(lanes.size,12);
});
test("wind and aurora use the same managed impact; signing cancels the signal immediately", () => {
  const bodies = [body("a"), body("b")];
  const event = { kind: "storm" as const, systemId: "app", bodyId: "b", startTime: 10, age: 3, duration: 8.7, seed: 1, angle: 0 };
  const frame = { time: 13, bodies, reducedMotion: false, events: [event] };
  assert.deepEqual(sampleStorm(frame), { index: 1, age: 3, duration: 8.7, seed: 1, startTime: 10 });
  assert.equal(sampleStorm({ ...frame, bodies: [bodies[0]!, { ...bodies[1]!, pendingSignatureCount: 0 }] }).index, -1);
  assert.equal(sampleStorm({ ...frame, events: [] }).index, -1);
  assert.equal(sampleStorm({ ...frame, reducedMotion: true, events: [] }).age, 3);
});
