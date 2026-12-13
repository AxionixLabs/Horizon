import assert from "node:assert/strict";
import test from "node:test";
import { forestEnvironment, shenzhenSun, type ForestSeason, type ForestWeather } from "../../frontend/features/plants/forest/environment.js";

test("深圳日照按同一绝对时间计算，不依赖浏览器时区", () => {
  const noon = shenzhenSun(new Date("2026-06-21T12:30:00+08:00"));
  assert.deepEqual(noon, shenzhenSun(new Date("2026-06-21T04:30:00Z")));
  assert.ok(noon.elevation > 80);
  assert.ok(shenzhenSun(new Date("2026-06-21T00:30:00+08:00")).elevation < -30);
  assert.ok(shenzhenSun(new Date("2026-12-21T12:30:00+08:00")).elevation < noon.elevation);
  assert.throws(() => shenzhenSun(new Date(NaN)), RangeError);
});
test("四季、四时、四天气的 64 种代表参数均有限且有界", () => {
  const seasons: ForestSeason[] = ["spring", "summer", "autumn", "winter"];
  const weathers: ForestWeather[] = ["clear", "overcast", "rain", "fog"];
  const hours = ["06", "12", "18", "00"];
  for (const previewSeason of seasons) for (const weather of weathers) for (const hour of hours) {
    const e = forestEnvironment({ instant: new Date("2026-06-21T" + hour + ":00:00+08:00"), previewSeason, weather });
    for (const value of [e.daylight, e.direct, e.fog, e.rain, e.firefly, e.lightX]) assert.ok(Number.isFinite(value) && value >= 0 && value <= 1);
    for (const color of [e.sky, e.far, e.middle, e.near, e.light]) assert.match(color, /^rgb\(\d+, \d+, \d+\)$/);
  }
});
test("日夜和雨雾共同作用，未知天气不冒充晴天", () => {
  const noon = new Date("2026-06-21T12:30:00+08:00"), night = new Date("2026-06-21T00:30:00+08:00");
  const clear = forestEnvironment({ instant: noon, weather: "clear" });
  const rain = forestEnvironment({ instant: noon, weather: "rain" });
  const dark = forestEnvironment({ instant: night, weather: "clear" });
  assert.ok(rain.direct < clear.direct && rain.rain > 0);
  assert.ok(dark.firefly > clear.firefly);
  assert.ok(forestEnvironment({ instant: night, weather: "rain" }).firefly < dark.firefly);
  assert.equal(forestEnvironment({ instant: noon }).weather, "unknown");
  assert.ok(forestEnvironment({ instant: noon, weather: "fog" }).fog > rain.fog);
});
test("跨年和晨昏连续变化，不按整点跳变", () => {
  for (const [a, b] of [["2026-12-31T23:59:59+08:00", "2027-01-01T00:00:00+08:00"], ["2026-06-21T05:59:59+08:00", "2026-06-21T06:00:00+08:00"]]) {
    const x = forestEnvironment({ instant: new Date(a!) }), y = forestEnvironment({ instant: new Date(b!) });
    assert.ok(Math.abs(x.elevation - y.elevation) < .1);
    assert.ok(Math.abs(x.daylight - y.daylight) < .01);
  }
});
