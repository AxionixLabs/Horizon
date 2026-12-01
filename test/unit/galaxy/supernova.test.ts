import assert from "node:assert/strict";
import test from "node:test";
import { createSupernova, supernovaEjectaPhase, supernovaEjectaTraits, supernovaFlow, supernovaPhase, supernovaPrelude, supernovaRadius, type SupernovaDesign, type SupernovaVisit } from "../../../frontend/features/task-header/galaxy/effects/supernova.js";
import { DistantEvents } from "../../../frontend/features/task-header/galaxy/effects/distant-events.js";

test("deep-sky locations avoid foreground bodies and vary without repeating the preceding morphology", () => {
  const field = { width: 1080, height: 600, obstacles: [{ x: 540, y: 300, radius: 85 }, { x: 940, y: 110, radius: 90 }] };
  let previous: SupernovaDesign | undefined;
  const styles = new Set<string>(), palettes = new Set<number>(), positions = new Set<string>();
  for (let seed = 0; seed < 100; seed++) {
    const design = createSupernova(seed, previous, field);
    assert.deepEqual(design, createSupernova(seed, previous, field));
    const radius = supernovaRadius(field.width, field.height, design.scale);
    for (const [width, height] of [[390, 600], [1080, 420], [3840, 2160]] as const) {
      assert.ok(supernovaRadius(width, height, design.scale) * 2 <= Math.min(width * .4, height * .6, 420), "distant clouds must not grow to foreground-system scale in fullscreen");
    }
    for (const body of field.obstacles) assert.ok(Math.hypot(design.x * field.width - body.x, design.y * field.height - body.y) > body.radius + radius * .4);
    assert.ok(design.x > .1 && design.x < .9 && design.y > .1 && design.y < .9);
    if (previous) {
      assert.notEqual(design.style, previous.style);
      assert.ok(Math.hypot(design.x - previous.x, design.y - previous.y) > .2);
    }
    styles.add(design.style); palettes.add(design.palette); positions.add(`${design.x}/${design.y}`); previous = design;
  }
  assert.equal(styles.size, 4); assert.equal(palettes.size, 4); assert.equal(positions.size, 100);
});

test("every supernova has a precursor, collapse, flash, ejecta and a continuous long-lived cloud", () => {
  for (let seed = 0; seed < 60; seed++) {
    const event: SupernovaVisit = { kind: "supernova", seed, design: createSupernova(seed), startTime: 0, duration: 50, age: 0 };
    const phase = (age: number) => supernovaPhase({ ...event, age });
    assert.equal(phase(0).opacity, 0); assert.ok(phase(5).star > .8);
    assert.ok(phase(8.5).collapse > .9); assert.ok(phase(10.5).flash > .9);
    assert.ok(phase(15).ejecta > .9 && phase(15).shock > .8);
    assert.ok(phase(45).cloud > .99 && phase(45).flash === 0);
    assert.equal(phase(50).opacity, 1); assert.equal(phase(80).opacity, 1);
    assert.equal(phase(50 + event.design.remnantLife).opacity, 0);
    assert.deepEqual(phase(50), supernovaPhase({ ...event, age: 50, retireAge: 50 }));
    assert.equal(supernovaPhase({ ...event, age: 74, retireAge: 50 }).opacity, 0);
    let before = phase(0);
    for (let frame = 1; frame < 24000; frame++) {
      const next = phase(frame / 60);
      assert.ok(next.expansion >= before.expansion);
      for (const key of ["opacity", "flash", "cloud", "ejecta", "shock"] as const) assert.ok(Math.abs(next[key] - before[key]) < .025);
      before = next;
    }
  }
});

test("remnants free the major slot, stay bounded, freeze with the shared clock and clear for reduced motion", () => {
  const sky = new DistantEvents(83), seen = new Set<number>();
  let transferred = 0, coexist = 0, previous: SupernovaVisit | undefined, lastStart = -Infinity, lastDuration = 0;
  for (let i = 0; i < 36000; i++) {
    sky.update(.1, true, true, false, false);
    assert.ok(sky.nebulae.length <= 2);
    const event = sky.event;
    if (previous && event?.seed !== previous.seed) {
      const remnant = sky.nebulae.find(value => value.seed === previous!.seed);
      assert.ok(remnant); assert.deepEqual(remnant.design, previous.design);
      assert.ok(Math.abs(remnant.age - previous.age - .1) < .00001);
      assert.equal(supernovaPhase(remnant).opacity, 1); transferred++;
    }
    if (event?.kind === "supernova" && !seen.has(event.seed)) {
      assert.ok(event.duration >= 45 && event.duration <= 60);
      assert.ok(event.startTime - lastStart - lastDuration >= 60);
      lastStart = event.startTime; lastDuration = event.duration; seen.add(event.seed);
    }
    if (sky.nebulae.length && event && event.kind !== "supernova") coexist++;
    if (sky.nebulae.length) {
      const snapshot = structuredClone(sky.nebulae);
      sky.update(3600, true, false, false, false);
      assert.deepEqual(sky.nebulae, snapshot);
    }
    previous = event?.kind === "supernova" ? structuredClone(event) : undefined;
  }
  assert.ok(transferred > 10 && coexist > 100);
  sky.update(.1, true, true, false, true); assert.deepEqual(sky.nebulae, []); assert.equal(sky.event, undefined);
  for (let i = 0; i < 3000; i++) sky.update(.1, true, true, false, false);
  sky.clear(); assert.deepEqual(sky.nebulae, []); assert.equal(sky.event, undefined);
});

test("ejecta launch independently and travel outward without jumps, with a distinct cadence for each shape", () => {
  const silhouettes = new Set<string>();
  for (const style of ["shell", "filament", "bipolar", "ring"] as const) {
    const traits = Array.from({ length: 56 }, (_, i) => supernovaEjectaTraits(713, i, style));
    const positions = traits.map(trait => supernovaEjectaPhase(16, 50, trait).expansion);
    assert.ok(Math.max(...positions) - Math.min(...positions) > .08, "fragments cannot form a single expanding hoop");
    assert.ok(new Set(traits.map(trait => trait.delay)).size > 50);
    silhouettes.add(JSON.stringify(positions));
    for (const trait of traits) {
      assert.equal(supernovaEjectaPhase(trait.delay * 50 - .001, 50, trait).opacity, 0);
      assert.ok(supernovaEjectaPhase(trait.delay * 50, 50, trait).opacity < 1e-12);
      assert.equal(supernovaEjectaPhase(50, 50, trait).opacity, 0);
      let previous = supernovaEjectaPhase(0, 50, trait);
      for (let frame = 1; frame <= 3000; frame++) {
        const next = supernovaEjectaPhase(frame / 60, 50, trait);
        assert.ok(next.expansion >= previous.expansion && next.expansion < 1);
        assert.ok(Math.abs(next.opacity - previous.opacity) < .01 && next.opacity >= 0 && next.opacity <= 1);
        assert.ok(Math.abs(next.turn - previous.turn) < .001 && Math.abs(next.turn) <= .16);
        previous = next;
      }
    }
  }
  assert.equal(silhouettes.size, 4);
});

test("nebula materials drift independently with bounded continuous motion and gradual dispersion", () => {
  const event: SupernovaVisit = { kind: "supernova", seed: 713, design: createSupernova(713), startTime: 0, duration: 50, age: 0 };
  const states = (age: number) => Array.from({ length: 4 }, (_, layer) => supernovaFlow({ ...event, age }, layer));
  assert.deepEqual(states(70), states(70), "same frozen age must produce identical flows");
  assert.notDeepEqual(states(70), states(85));
  assert.equal(new Set(states(70).map(flow => `${flow.x}/${flow.y}/${flow.angle}`)).size, 4);
  let previous = states(0);
  for (let frame = 1; frame <= 18000; frame++) {
    const flows = states(frame / 60);
    for (const [layer, flow] of flows.entries()) {
      assert.ok(Math.abs(flow.x) <= .016 && Math.abs(flow.y) <= .012 && Math.abs(flow.angle) <= .038);
      assert.ok(flow.spread >= previous[layer]!.spread && flow.spread <= 1.13);
      for (const key of ["x", "y", "angle", "shear", "spread", "erosion"] as const) assert.ok(Math.abs(flow[key] - previous[layer]![key]) < .001);
    }
    previous = flows;
  }
});

test("the visible prelude swells, cools and contracts before ignition, then fades continuously into the blast", () => {
  for (const duration of [45, 50, 60]) for (const seed of [1, 32, 713]) {
    const event: SupernovaVisit = { kind: "supernova", seed, design: createSupernova(seed), startTime: 0, duration, age: 0 };
    const at = (t: number) => supernovaPrelude({ ...event, age: duration * t });
    assert.equal(at(0).visible, 0);
    assert.ok(at(.1).visible === 1 && at(.1).radius > 1.8 && at(.1).corona === 1);
    assert.ok(at(.166).radius < at(.1).radius * .3 && at(.166).cool > .8 && at(.166).hush === 1);
    assert.ok(at(.14).infall > .9 && at(.17).corona < .02);
    assert.equal(at(.245).visible, 0);
    assert.deepEqual(at(.14), at(.14), "frozen age retains exactly the same buildup");
    let previous = at(0);
    for (let frame = 1; frame <= duration * 60 * .3; frame++) {
      const next = supernovaPrelude({ ...event, age: frame / 60 });
      for (const key of ["visible", "swell", "collapse", "cool", "corona", "infall", "hush"] as const) {
        assert.ok(next[key] >= 0 && next[key] <= 1);
        assert.ok(Math.abs(next[key] - previous[key]) < .035, `${key} cannot flash between frames`);
      }
      assert.ok(Math.abs(next.radius - previous.radius) < .04);
      previous = next;
    }
  }
});
