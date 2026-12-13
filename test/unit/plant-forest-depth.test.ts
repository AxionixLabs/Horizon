import assert from "node:assert/strict";
import test from "node:test";
import { buildFireflies, FIREFLY_BUDGET } from "../../frontend/features/plants/forest/optical-depth.js";
import { FOREST_VIEW } from "../../frontend/features/plants/forest/composition.js";
import { forestEnvironment } from "../../frontend/features/plants/forest/environment.js";

test("固定粒子预算、分层、稳定身份与漂移边界", () => {
  const lights = buildFireflies();
  assert.deepEqual(lights, buildFireflies());
  assert.equal(lights.length, FIREFLY_BUDGET);
  assert.equal(new Set(lights.map(light => light.id)).size, FIREFLY_BUDGET);
  assert.equal(lights.filter(light => light.depth === "far").length, 28);
  assert.equal(lights.filter(light => light.depth === "near").length, 16);
  for (const light of lights) {
    for (const x of [light.x, light.x + light.driftX]) assert.ok(x > 0 && x < FOREST_VIEW.width);
    for (const y of [light.y, light.y + light.driftY]) assert.ok(y > 0 && y < FOREST_VIEW.height);
    assert.ok(light.strength > 0 && light.strength <= 1);
    assert.ok(light.duration >= 6 && light.duration <= 11);
    assert.ok(light.depth === "far" ? light.radius <= 1.12 : light.radius >= 1.1);
  }
});
test("暖霞独立于冷青夜色，夜间不出现太阳暖霞", () => {
  const noon = forestEnvironment({ instant: new Date("2026-07-15T12:30:00+08:00"), weather: "clear" });
  const dusk = forestEnvironment({ instant: new Date("2026-07-15T19:15:00+08:00"), weather: "clear" });
  const night = forestEnvironment({ instant: new Date("2026-07-15T22:00:00+08:00"), weather: "clear" });
  const rain = forestEnvironment({ instant: new Date("2026-07-15T19:15:00+08:00"), weather: "rain" });
  assert.equal(noon.warmGlow, 0);
  assert.equal(night.warmGlow, 0);
  assert.ok(dusk.warmGlow > rain.warmGlow && rain.warmGlow > 0);
  assert.ok(night.firefly > noon.firefly);
});
test("光学材质颜色在全天所有天气保持有效 RGB", () => {
  for (const weather of ["clear", "cloudy", "overcast", "rain", "fog", "unknown"] as const)
    for (let h = 0; h < 24; h++) {
      const e = forestEnvironment({ instant: new Date(Date.UTC(2026, 6, 15, h)), weather });
      for (const color of [e.leafShadow, e.leafLight, e.barkLight, e.soilLight]) {
        const match = /^rgb\((\d+), (\d+), (\d+)\)$/.exec(color);
        assert.ok(match);
        assert.ok(match.slice(1).every(c => Number(c) >= 0 && Number(c) <= 255));
      }
    }
});
