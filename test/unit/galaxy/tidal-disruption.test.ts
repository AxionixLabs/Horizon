import assert from "node:assert/strict";
import test from "node:test";
import { TidalDisruptions, disruptionPhase } from "../../../frontend/features/task-header/galaxy/effects/tidal-disruption.js";
import { EventDirector } from "../../../frontend/features/task-header/galaxy/effects/event-director.js";

test("tidal encounters vary by seed, freeze without catching up and respect quiet intervals", () => {
  function simulate(seed: number) {
    const events = new TidalDisruptions(seed), seen: { seed: number; time: number }[] = [];
    let previous: number | undefined;
    for (let i = 0; i < 12000; i++) {
      events.update(.1, true, false, false);
      const event = events.event;
      if (event && event.seed !== previous) {
        seen.push({ seed: event.seed, time: i / 10 }); previous = event.seed;
        const frozen = structuredClone(event);
        for (let j = 0; j < 20; j++) events.update(3600, false, false, false);
        assert.deepEqual(events.event, frozen);
      }
    }
    assert.ok(seen.length > 5 && seen[0]!.time >= 18 && seen[0]!.time <= 32);
    for (let i = 1; i < seen.length; i++) assert.ok(seen[i]!.time - seen[i - 1]!.time >= 110);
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
  for (const age of [0, 28, 100]) assert.deepEqual(disruptionPhase(age), { star: 0, stretch: age ? 1 : 0, stream: 0, heat: 0, jet: 0 });
  assert.ok(disruptionPhase(3).star === 1 && disruptionPhase(3).stream === 0);
  assert.ok(disruptionPhase(10).stream === 1 && disruptionPhase(10).jet === 0);
  assert.ok(disruptionPhase(16).star === 0 && disruptionPhase(16).jet === 1);
  let previous = disruptionPhase(0);
  for (let i = 1; i <= 2800; i++) {
    const next = disruptionPhase(i / 100);
    for (const key of ["star", "stretch", "stream", "heat", "jet"] as const) {
      assert.ok(next[key] >= 0 && next[key] <= 1);
      assert.ok(Math.abs(next[key] - previous[key]) < .01);
    }
    previous = next;
  }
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
