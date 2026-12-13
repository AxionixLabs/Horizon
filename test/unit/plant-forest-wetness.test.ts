import assert from "node:assert/strict";
import test from "node:test";
import { forestEnvironment, type ForestWeather } from "../../frontend/features/plants/forest/environment.js";

test("湿润目标与天气一致且有界，不把雾等同降雨", () => {
  const instant = new Date("2026-07-15T12:30:00+08:00");
  const sample = (weather: ForestWeather) => forestEnvironment({ instant, weather });
  const rain = sample("rain"), fog = sample("fog"), clear = sample("clear");
  assert.ok(rain.wetness > fog.wetness && fog.wetness > clear.wetness);
  assert.equal(fog.rain, 0);
  for (const weather of ["clear", "cloudy", "overcast", "rain", "fog", "unknown"] as const) {
    const value = sample(weather).wetness;
    assert.ok(Number.isFinite(value) && value >= 0 && value <= 1);
  }
});
test("视觉湿润与日照独立，雨夜不产生直射日光", () => {
  const noon = forestEnvironment({ instant: new Date("2026-07-15T12:30:00+08:00"), weather: "rain" });
  const night = forestEnvironment({ instant: new Date("2026-07-15T22:00:00+08:00"), weather: "rain" });
  assert.equal(noon.wetness, night.wetness);
  assert.equal(night.direct, 0);
});
