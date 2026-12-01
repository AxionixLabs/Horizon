import assert from "node:assert/strict";
import test from "node:test";
import { accretionWeather } from "../../../frontend/features/task-header/galaxy/effects/accretion-weather.js";
import { blackHolePlacement } from "../../../frontend/features/task-header/galaxy/render/black-hole.js";

test("black-hole weather varies by seed with bounded, continuous changes across episode boundaries", () => {
  const peaks = new Set<string>();
  let previous = accretionWeather(0, 713);
  for (let i = 1; i <= 60000; i++) {
    const time = i / 100, next = accretionWeather(time, 713);
    for (const key of ["eclipse", "shear", "flare", "turbulence"] as const) {
      assert.ok(next[key] >= 0 && next[key] <= 1);
      assert.ok(Math.abs(next[key] - previous[key]) < .006, `${key} cannot jump at ${time}`);
      if (next[key] > .9) peaks.add(key);
    }
    assert.ok(Math.abs(next.twist - previous.twist) < .004);
    assert.ok(Math.abs(next.bearing - previous.bearing) < .012);
    previous = next;
  }
  for (const mode of ["eclipse", "shear", "flare"]) assert.ok(peaks.has(mode), `must see ${mode}`);
  const sequence = (seed: number) => Array.from({ length: 100 }, (_, i) => accretionWeather(i * .7, seed));
  assert.deepEqual(sequence(713), sequence(713), "pausing and resuming the same clock cannot reroll the effect");
  assert.notDeepEqual(sequence(713), sequence(714));
});

test("black-hole moves slightly left while its full hit area remains inside desktop and narrow scenes", () => {
  for (const width of [320, 390, 600, 650, 960, 1440, 2560]) {
    const placed = blackHolePlacement(width, 600), compact = width < 650;
    const original = Math.max(8, Math.min(width - 160 * placed.scale - 8, width * (compact ? .18 : .88) - 80 * placed.scale));
    assert.ok(placed.x <= original && original - placed.x <= (compact ? 10 : 24) + .0001);
    assert.ok(placed.x >= 8 && placed.x + 160 * placed.scale <= width - 8);
    assert.ok(placed.y >= 8 && placed.y + 112 * placed.scale <= 600 - 8);
    if (!compact) assert.equal(original - placed.x, 24);
  }
});
