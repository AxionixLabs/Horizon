import assert from "node:assert/strict";
import test from "node:test";
import { DistantEvents } from "../../../frontend/features/task-header/galaxy/effects/distant-events.js";
import { createVacuumTransition, vacuumPhase, type VacuumStyle } from "../../../frontend/features/task-header/galaxy/effects/vacuum-transition.js";

test("vacuum visits vary each time, last 25–40 seconds, cool down 60–120 seconds and freeze without catchup", () => {
  const sky = new DistantEvents(83), seen = new Set<number>();
  const visits: { start: number; duration: number; style: VacuumStyle }[] = [];
  for (let i = 0; i < 24000; i++) {
    sky.update(.1, true, true, false, false);
    const event = sky.event;
    if (event?.kind !== "vacuum" || seen.has(event.seed)) continue;
    seen.add(event.seed);
    assert.ok(event.duration >= 25 && event.duration <= 40);
    const previous = visits.at(-1);
    if (previous) {
      assert.ok(event.startTime - previous.start - previous.duration >= 60);
      // Other distant visitors may use the due slot, but cannot indefinitely starve this family.
      assert.ok(event.startTime - previous.start - previous.duration <= 149);
      assert.notEqual(event.transition.style, previous.style);
    }
    visits.push({ start: event.startTime, duration: event.duration, style: event.transition.style });
    const frozen = structuredClone(event);
    for (let j = 0; j < 20; j++) sky.update(60, true, false, false, false);
    assert.deepEqual(sky.event, frozen);
    sky.update(60, true, true, false, false);
    assert.ok(Math.abs(sky.event!.age - frozen.age - .1) < .00001);
  }
  assert.ok(visits.length >= 12);
  assert.equal(new Set(visits.map(visit => visit.style)).size, 3);
  sky.update(.1, true, true, false, true);
  assert.equal(sky.event, undefined);
});

test("vacuum boundaries expand continuously and all variants fade in and out without jumps", () => {
  const styles = new Set<VacuumStyle>(), palettes = new Set<number>(), positions = new Set<string>();
  for (let seed = 0; seed < 60; seed++) {
    const design = createVacuumTransition(seed);
    assert.deepEqual(design, createVacuumTransition(seed));
    styles.add(design.style); palettes.add(design.palette); positions.add(`${design.x}/${design.y}`);
    assert.equal(vacuumPhase(0, 35, design).opacity, 0);
    assert.equal(vacuumPhase(35, 35, design).opacity, 0);
    assert.equal(vacuumPhase(100, 35, design).opacity, 0);
    const opening = vacuumPhase(.01, 35, design).radius - vacuumPhase(0, 35, design).radius;
    const closing = vacuumPhase(35, 35, design).radius - vacuumPhase(34.99, 35, design).radius;
    const middle = vacuumPhase(17.51, 35, design).radius - vacuumPhase(17.5, 35, design).radius;
    assert.ok(opening < middle * .02 && closing < middle * .02, "expansion eases in and out instead of starting at full speed");
    let previous = vacuumPhase(0, 35, design);
    for (let step = 1; step <= 3500; step++) {
      const next = vacuumPhase(step / 100, 35, design);
      assert.ok(next.radius >= previous.radius);
      assert.ok(next.radius - previous.radius < .0006, "the front cannot jump across the viewport between adjacent frames");
      assert.ok(Math.abs(next.opacity - previous.opacity) < .003);
      assert.ok(next.x > 0 && next.x < 1 && next.y > 0 && next.y < 1);
      previous = next;
    }
  }
  assert.equal(styles.size, 3); assert.equal(palettes.size, 4); assert.equal(positions.size, 60);
});
