import assert from "node:assert/strict";
import { test } from "node:test";
import { advanceOrbit, focusOpacity } from "../../../frontend/features/task-header/galaxy/math/orbit-motion.js";
import { surfaceSample } from "../../../frontend/features/task-header/galaxy/render/stellar-surface.js";

test("resuming an orbit has no position jump, reaches normal speed in 280 ms and is cadence-independent", () => {
  const whole = { time: 10, gain: 0 }, stepped = { ...whole };
  advanceOrbit(whole, 0); assert.equal(whole.time, 10);
  advanceOrbit(whole, 1000);
  for (let i = 0; i < 100; i++) advanceOrbit(stepped, 10);
  assert.ok(Math.abs(whole.time - 10.86) < 1e-9);
  assert.ok(Math.abs(whole.time - stepped.time) < 1e-9); assert.equal(whole.gain, 1);
  const ramp = { time: 0, gain: 0 };
  advanceOrbit(ramp, 140); assert.equal(ramp.gain, .5); assert.ok(Math.abs(ramp.time - .02625) < 1e-9);
  advanceOrbit(ramp, 140); assert.equal(ramp.gain, 1); assert.ok(Math.abs(ramp.time - .14) < 1e-9);
});

test("orbit focus finishes in finite time, can reverse, and is instant while paused or reduced", () => {
  let value = focusOpacity(0, true, 75, false); assert.equal(value, .5);
  value = focusOpacity(value, false, 30, false); assert.ok(Math.abs(value - .3) < 1e-9);
  assert.equal(focusOpacity(value, false, 100, false), 0);
  assert.equal(focusOpacity(0, true, 150, false), 1);
  assert.equal(focusOpacity(.2, true, 0, true), 1);
  assert.equal(focusOpacity(.8, false, 0, true), 0);
});

test("stellar samples blend continuously through atlas seams, including economy mode", () => {
  for (const time of [-500, -.25, 0, .125, .25, 8, 15.875, 16, 500]) {
    const normal = surfaceSample(time, false), economy = surfaceSample(time, true);
    for (const sample of [normal, economy]) {
      assert.ok(sample.frame >= 0 && sample.frame < 64); assert.ok(sample.next >= 0 && sample.next < 64);
      assert.ok(sample.blend >= 0 && sample.blend < 1);
    }
    assert.equal(economy.frame % 2, 0); assert.deepEqual(normal, surfaceSample(time + 16, false));
  }
  assert.deepEqual(surfaceSample(15.875, false), { frame: 63, next: 0, blend: .5 });
  assert.deepEqual(surfaceSample(.125, false), { frame: 0, next: 1, blend: .5 });
});
