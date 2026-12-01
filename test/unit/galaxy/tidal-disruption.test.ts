import assert from "node:assert/strict";
import test from "node:test";
import { TidalDisruptions, createDisruption, disruptionPhase, disruptionSize, type DisruptionStyle, type JetStyle } from "../../../frontend/features/task-header/galaxy/effects/tidal-disruption.js";
import { accretionAngle, accretionPose } from "../../../frontend/features/task-header/galaxy/render/accretion-disk.js";
import { EventDirector } from "../../../frontend/features/task-header/galaxy/effects/event-director.js";

test("tidal encounters vary by seed, freeze without catching up and respect quiet intervals", () => {
  function simulate(seed: number) {
    const events = new TidalDisruptions(seed), seen: { seed: number; time: number; style: DisruptionStyle; jet: JetStyle }[] = [];
    let previous: number | undefined;
    for (let i = 0; i < 12000; i++) {
      events.update(.1, true, false, false);
      const event = events.event;
      if (event && event.seed !== previous) {
        seen.push({ seed: event.seed, time: i / 10, style: event.style, jet: event.jetStyle }); previous = event.seed;
        const frozen = structuredClone(event);
        for (let j = 0; j < 20; j++) events.update(3600, false, false, false);
        assert.deepEqual(events.event, frozen);
      }
    }
    assert.ok(seen.length > 5 && seen[0]!.time >= 18 && seen[0]!.time <= 32);
    for (let i = 1; i < seen.length; i++) {
      assert.ok(seen[i]!.time - seen[i - 1]!.time >= 110);
      assert.notEqual(seen[i]!.style, seen[i - 1]!.style, "adjacent encounters never repeat their silhouette");
      assert.notEqual(seen[i]!.jet, seen[i - 1]!.jet, "every encounter has a burst, with no adjacent repeated jet shape");
    }
    for (let i = 0; i + 2 < seen.length; i += 3) assert.equal(new Set(seen.slice(i, i + 3).map(event => event.style)).size, 3);
    return seen;
  }
  assert.deepEqual(simulate(713), simulate(713)); assert.notDeepEqual(simulate(713), simulate(714));
  const events = new TidalDisruptions(713);
  const current = () => events.event;
  for (let i = 0; i < 600; i++) events.update(.1, true, true, false);
  assert.equal(events.event, undefined);
  events.update(.1, true, false, false); assert.ok(events.event);
  events.update(3600, true, false, false); assert.equal(current()?.age, .1, "resuming cannot skip the destruction sequence");
  events.update(.1, true, false, true); assert.equal(events.event, undefined);
});

test("the star dies into a stream before the jets ignite, then every layer fades continuously to zero", () => {
  for (const style of ["stream", "fan", "jet"] as const) for (const size of [.7, 1.1, 1.5]) {
    const event = createDisruption(713, style, "knotted", size);
    const phase = (age: number) => disruptionPhase({ ...event, age: age * event.duration / 28 });
    for (const age of [0, 28, 100]) assert.deepEqual(phase(age), { star: 0, stretch: age ? 1 : 0, stream: 0, heat: 0, jet: 0 });
    assert.ok(phase(3).star === 1 && phase(3).stream === 0);
    assert.ok(phase(10).stream === 1 && phase(10).jet === 0);
    assert.ok(phase(16).star === 0 && phase(16).jet === 1, `${style} must reach a full burst after the star is torn apart`);
    let previous = phase(0);
    for (let i = 1; i <= 2800; i++) {
      const next = phase(i / 100);
      for (const key of ["star", "stretch", "stream", "heat", "jet"] as const) {
        assert.ok(next[key] >= 0 && next[key] <= 1);
        assert.ok(Math.abs(next[key] - previous[key]) < .01);
      }
      previous = next;
    }
  }
});

test("star size scales event energy monotonically within a fixed rendering budget", () => {
  const small = disruptionSize(.7), large = disruptionSize(1.5);
  for (const key of ["length", "width", "brightness", "fragments", "lifetime"] as const) assert.ok(large[key] > small[key]);
  assert.deepEqual(disruptionSize(100), large); assert.deepEqual(disruptionSize(-1), small);
  assert.ok(large.fragments <= 36 && large.length <= 246 && small.length >= 174 && large.brightness <= 1);
  for (const style of ["stream", "fan", "jet"] as const) {
    const short = createDisruption(1, style, "pencil", .7), long = createDisruption(1, style, "pencil", 1.5);
    assert.ok(short.duration < long.duration && long.duration <= 41);
  }
});

test("disk layers rotate faster inside and their shared jet orientation precesses without jumps", () => {
  assert.ok(accretionAngle(1, 23) > accretionAngle(1, 37) && accretionAngle(1, 37) > accretionAngle(1, 54));
  let previous = accretionPose(0), min = previous.angle, max = previous.angle;
  for (let i = 1; i <= 12000; i++) {
    const pose = accretionPose(i / 100);
    assert.ok(Math.abs(pose.angle - previous.angle) < .001 && Math.abs(pose.inclination - previous.inclination) < .001);
    assert.ok(pose.inclination >= .15 && pose.inclination <= .41);
    min = Math.min(min, pose.angle); max = Math.max(max, pose.angle); previous = pose;
  }
  assert.ok(min < -.3 && max > .3, "the disk changes its leaning direction rather than staying tilted one way");
});

test("the shared director avoids overlapping decorative visits but preserves business storm priority", () => {
  const director = new EventDirector(713);
  let sawTidal = false, sawStormDuringTidal = false;
  for (let i = 0; i < 6000; i++) {
    director.update([{ id: "app", time: i / 10, available: true, visible: true, bodies: [{ id: "task", readyCount: i > 450 ? 1 : 0 }] }], .1, false, false);
    if (!director.tidalEvent) continue;
    sawTidal = true;
    assert.equal(director.distantEvent, undefined);
    assert.ok(director.events.every(event => event.kind !== "comet"));
    if (director.events.some(event => event.kind === "storm")) sawStormDuringTidal = true;
  }
  assert.ok(sawTidal && sawStormDuringTidal);
  const frozen = structuredClone(director.tidalEvent);
  director.update([{ id: "app", time: 600, available: false, bodies: [] }], 0, false, false, false);
  assert.deepEqual(director.tidalEvent, frozen);
  director.clear(); assert.equal(director.tidalEvent, undefined);
});

test("black-hole inspection freezes only its event clock and galaxy inspection does not hold it", () => {
  const director = new EventDirector(713);
  const source = { id: "app", time: 0, available: true, visible: true, bodies: [] };
  for (let i = 0; i < 1000 && !director.tidalEvent; i++) {
    source.time += .1;
    director.update([source], .1, false, false, true, true);
  }
  assert.ok(director.tidalEvent);
  const frozen = structuredClone(director.tidalEvent);
  for (let i = 0; i < 200; i++) {
    source.time += .1;
    director.update([source], .1, false, false, true, false);
  }
  assert.deepEqual(director.tidalEvent, frozen, "other galaxies can advance while the black hole is held");
  director.update([{ ...source, available: false }], .1, false, false, false, true);
  assert.equal(director.tidalEvent?.age, frozen.age + .1, "holding a galaxy resumes the black hole without catchup");
});
