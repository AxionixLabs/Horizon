import assert from "node:assert/strict";
import { test } from "node:test";
import { coronaProfile, CORONA_RADIUS, CORONA_SAMPLES } from "../../../frontend/features/task-header/galaxy/effects/corona-profile.js";
import { createCoronaMotion, sampleCoronaActivity } from "../../../frontend/features/task-header/galaxy/effects/corona-motion.js";

const systems = ["app", "web", "productivity"];

test("corona contours evolve, replay at the same host time and preserve their cached source geometry", () => {
  for (const id of systems) {
    const profile = coronaProfile(id, 913), original = structuredClone(profile), motion = createCoronaMotion(profile, 913);
    const first = structuredClone(motion.sample(2)), buffers = motion.sample(2).map(strand => strand.points);
    assert.deepEqual(motion.sample(2), first, "a held clock freezes the complete corona");
    const next = structuredClone(motion.sample(6));
    assert.ok(next.filter((strand, i) => strand.points.some((value, j) => Math.abs(value - first[i]!.points[j]!) > 1)).length > next.length / 2, `${id} has visible contour movement while individual regions can stay quiet`);
    assert.deepEqual(motion.sample(2), first, "sampling is independent of FPS and previous draws");
    assert.ok(motion.sample(6).every((strand, i) => strand.points === buffers[i]), "buffers are reused");
    assert.deepEqual(profile, original);
  }
});

test("corona roots remain submerged, magnetic loops keep both feet anchored and all tips fit the stellar canvas", () => {
  for (const id of systems) for (const seed of [1, 913, 0x7fffffff]) {
    const profile = coronaProfile(id, seed), motion = createCoronaMotion(profile, seed);
    for (let time = 0; time < 240; time += .4) {
      const strands = motion.sample(time, .9, 52);
      for (const [i, strand] of strands.entries()) {
        assert.deepEqual(strand.points.slice(0, 2), profile.paths[i]!.points.slice(0, 2));
        if (id === "web") assert.deepEqual(strand.points.slice(-2), profile.paths[i]!.points.slice(-2));
        for (let j = 0; j < strand.points.length; j += 2) {
          const radius = Math.hypot(strand.points[j]!, strand.points[j + 1]!);
          assert.ok(Number.isFinite(radius) && radius < CORONA_RADIUS * 4.9, `${id}: ${radius}`);
        }
      }
    }
  }
});

test("random targets and active-region boundaries never make a contour jump", () => {
  for (const id of systems) {
    const motion = createCoronaMotion(coronaProfile(id, 71), 71);
    for (let time = 0; time < 120; time += .08) {
      const before = motion.sample(time).map(strand => strand.points.slice());
      const after = motion.sample(time + 1 / 60);
      assert.ok(after.every((strand, i) => strand.points.every((value, j) => Math.abs(value - before[i]![j]!) < .75)), `${id} at ${time}`);
    }
  }
});

test("local activity has quiet gaps, bounded duration, varied regions and no long-running catch-up loop", () => {
  const state = { path: 0, energy: 0 }, starts: number[] = [], durations: number[] = [], regions = new Set<number>();
  let previous = false, start = 0;
  for (let tick = 0; tick < 9000; tick++) {
    const time = tick / 10;
    sampleCoronaActivity(time, 83, 7, state);
    assert.ok(state.energy >= 0 && state.energy <= 1 && state.path >= 0 && state.path < 7);
    const active = state.energy > 0;
    if (active && !previous) { start = time; starts.push(time); regions.add(state.path); }
    if (!active && previous) durations.push(time - start);
    previous = active;
  }
  assert.ok(regions.size > 3);
  assert.ok(durations.every(duration => duration >= 3.9 && duration <= 8.1));
  assert.ok(starts.slice(1).every((start, i) => start - starts[i]! >= 19.9 && start - starts[i]! <= 40.1));
  assert.ok(Number.isFinite(sampleCoronaActivity(1e8, 83, 7, state).energy));
});

test("flare energizes only one anchored region and economic sampling preserves the same silhouette", () => {
  for (const id of systems) {
    const motion = createCoronaMotion(coronaProfile(id, 44), 44);
    const calm = structuredClone(motion.sample(5)), flare = structuredClone(motion.sample(5, 1, 9));
    assert.equal(flare.filter((strand, i) => strand.width !== calm[i]!.width).length, 1);
    const economy = motion.sample(5, 1, 9, true);
    for (const [i, strand] of economy.entries()) for (let point = 0; point <= CORONA_SAMPLES; point += 2) {
      assert.equal(strand.points[point * 2], flare[i]!.points[point * 2]);
      assert.equal(strand.points[point * 2 + 1], flare[i]!.points[point * 2 + 1]);
    }
    assert.deepEqual(motion.sample(5, 1, 9), flare, "returning to full quality does not reuse stale intermediate points");
  }
});
