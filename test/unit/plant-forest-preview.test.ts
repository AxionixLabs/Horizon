import assert from "node:assert/strict";
import test from "node:test";
import { PREVIEW_PRESETS, previewEnvironment } from "../../frontend/features/plants/forest/preview-model.js";

test("晴昼、雨暮、晴夜预设可确定性复现", () => {
  const [day, rain, night] = PREVIEW_PRESETS.map(p => previewEnvironment("summer", p.hour, p.weather));
  assert.ok(day!.daylight > .9);
  assert.ok(rain!.rain > 0 && rain!.direct < day!.direct);
  assert.ok(night!.daylight < .01 && night!.firefly > day!.firefly);
  assert.deepEqual(day, previewEnvironment("summer", "12:30", "clear"));
});
test("季节采用不同深圳日照日期，拒绝非法时间", () => {
  assert.ok(previewEnvironment("summer", "12:30", "clear").elevation > previewEnvironment("winter", "12:30", "clear").elevation);
  for (const hour of ["24:00", "12:60", "9:00", "noon"]) assert.throws(() => previewEnvironment("summer", hour, "clear"), RangeError);
});
