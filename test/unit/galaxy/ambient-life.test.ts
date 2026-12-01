import assert from "node:assert/strict";
import test from "node:test";
import { EventDirector } from "../../../frontend/features/task-header/galaxy/effects/event-director.js";
import { DistantEvents } from "../../../frontend/features/task-header/galaxy/effects/distant-events.js";
import { cloudEvolution, oceanGlint } from "../../../frontend/features/task-header/galaxy/effects/surface-weather.js";
import { ringGlintIntensity } from "../../../frontend/features/task-header/galaxy/render/ring-glints.js";
import { distantPosition } from "../../../frontend/features/task-header/galaxy/render/distant-sky.js";
import { probePass } from "../../../frontend/features/task-header/galaxy/effects/probe.js";
import { ambientCandidates } from "../../../frontend/features/task-header/galaxy/effects/ambient-policy.js";
import type { EffectBody } from "../../../frontend/features/task-header/galaxy/effects/types.js";

test("rare visits have repeatable paths, bounded concurrency, long cooldowns and no resume catch-up", () => {
  const simulate = (seed: number) => {
    const sky = new DistantEvents(seed), seen = new Set<number>(), sequence: string[] = [], last = new Map<string, number>();
    for (let i = 0; i < 18000; i++) {
      sky.update(.1, true, true, false, false);
      const event = sky.event;
      if (!event) continue;
      const point = distantPosition(event);
      assert.ok(point.x >= -.081 && point.x <= 1.081 && point.y >= -.01 && point.y <= .91);
      assert.ok(point.opacity >= 0 && point.opacity <= 1);
      if (seen.has(event.seed)) continue;
      const previous = last.get(event.kind);
      if (previous !== undefined) assert.ok(event.startTime - previous >= (event.kind === "vacuum" || event.kind === "supernova" ? 60 : event.kind === "echo" ? 240 : 120));
      last.set(event.kind, event.startTime); seen.add(event.seed); sequence.push(`${event.kind}:${event.seed}:${event.startTime}`);
      const frozen = structuredClone(event);
      for (let j = 0; j < 20; j++) sky.update(3600, true, false, false, false);
      assert.deepEqual(sky.event, frozen);
    }
    for (const kind of ["echo", "wanderer", "vacuum", "supernova"]) assert.ok(sequence.some(entry => entry.startsWith(kind)));
    return sequence;
  };
  assert.deepEqual(simulate(56), simulate(56)); assert.notDeepEqual(simulate(56), simulate(57));
  const sky = new DistantEvents(56);
  for (let i = 0; i < 1000; i++) sky.update(.1, true, true, true, false);
  assert.equal(sky.event, undefined, "a busy scene defers rare starts");
  sky.update(.1, true, true, false, false); assert.ok(sky.event);
  sky.update(.1, true, true, false, true); assert.equal(sky.event, undefined);
  sky.update(.1, false, true, false, false); assert.equal(sky.event, undefined);
});

test("new local events respect surface eligibility, per-kind cooldowns, task priority and removed targets", () => {
  const bodies = [
    { id: "ocean", ocean: true, hasRing: true, readyCount: 0 },
    { id: "logo", ocean: true, hasLogo: true, hasRing: true, readyCount: 0 },
    { id: "pending", ocean: true, hasRing: true, readyCount: 1 },
  ];
  const source = (time: number) => [{ id: "app", time, available: true, visible: true, bodies }];
  assert.ok(!ambientCandidates(source(0)[0]!).some(candidate => candidate.kind === "clouds" && candidate.bodyId === "logo"));
  assert.ok(!ambientCandidates(source(0)[0]!).some(candidate => candidate.kind === "probe" && candidate.bodyId === "pending"));
  const director = new EventDirector(16), last = new Map<string, { start: number; duration: number }>(), seen = new Set<number>(), kinds = new Set<string>();
  for (let i = 0; i < 30000; i++) {
    const time = i / 10;
    director.update(source(time), .1, false, false);
    assert.ok(director.events.length <= 1, "one host never runs overlapping events");
    for (const event of director.events) {
      if (seen.has(event.seed)) continue;
      seen.add(event.seed); kinds.add(event.kind);
      if (["comet", "storm"].includes(event.kind)) continue;
      const previous = last.get(event.kind);
      if (previous) assert.ok(event.startTime - previous.start >= previous.duration + (event.kind === "probe" ? 180 : event.kind === "clouds" ? 40 : 18) - .01);
      last.set(event.kind, { start: event.startTime, duration: event.duration });
    }
  }
  for (const kind of ["probe", "clouds", "glint", "storm"]) assert.ok(kinds.has(kind), `${kind} must not starve`);
  director.update([{ ...source(3000)[0]!, bodies: [] }], 0, false, false);
  assert.ok(director.events.every(event => !event.bodyId));
  director.clear(); assert.equal(director.distantEvent, undefined); assert.deepEqual(director.events, []);
});

test("ocean highlights follow geometry; cloud episodes gather before lighting and disperse without flashes at the ends", () => {
  const body = { lightX: 1, lightY: 0, lightZ: 0, orbitAngle: .8, spinPeriod: 100 } as EffectBody;
  const first = oceanGlint(body, 3);
  assert.ok(first.x > 0 && first.y === 0 && first.opacity > 0);
  assert.ok(oceanGlint({ ...body, lightX: -1 }, 3).x < 0);
  assert.equal(oceanGlint({ ...body, lightX: 0, lightZ: -1 }, 3).opacity, 0);
  assert.notEqual(first.opacity, oceanGlint(body, 30).opacity);
  let flashes = 0;
  for (let seed = 0; seed < 50; seed++) {
    assert.equal(cloudEvolution(0, 22, seed).density, 0);
    assert.equal(cloudEvolution(22, 22, seed).density, 0);
    let previous = 0;
    for (let age = 0; age <= 22; age += .05) {
      const cloud = cloudEvolution(age, 22, seed);
      if (cloud.flash > 0) { flashes++; assert.ok(cloud.density > .9 && age > 10); }
      assert.ok(Math.abs(cloud.flash - previous) < .15, "cloud light rises smoothly"); previous = cloud.flash;
    }
  }
  assert.ok(flashes > 0);
});

test("glints fade smoothly and probes remain within their envelope, vary by seed and never land on the logo", () => {
  assert.equal(ringGlintIntensity(0, 5, 1, 1, 4, 0), 0);
  assert.equal(ringGlintIntensity(5, 5, 1, 1, 4, 0), 0);
  assert.equal(ringGlintIntensity(2, 5, 0, 1, 4, 0), 0);
  assert.equal(ringGlintIntensity(2, 5, 1, 0, 4, 0), 0);
  assert.notDeepEqual(probePass(5, 12, 1), probePass(5, 12, 2));
  for (let i = 0; i <= 120; i++) {
    const pass = probePass(i / 10, 12, 1);
    assert.ok(pass.radius >= 1.85 && pass.radius <= 2.15);
    assert.ok(pass.radius * .72 > 1.3, "projected path stays outside the body");
    assert.ok(pass.opacity >= 0 && pass.opacity <= 1);
  }
  assert.equal(probePass(0, 12, 1).opacity, 0); assert.equal(probePass(12, 12, 1).opacity, 0);
});
