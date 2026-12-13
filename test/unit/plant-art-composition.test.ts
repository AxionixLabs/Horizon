import assert from "node:assert/strict";
import test from "node:test";
import { buildGroundStrokes,GROUND_STROKE_BUDGET,PLANT_ART_ANCHOR,PLANT_ART_VIEW,soilPath } from "../../frontend/features/plants/forest/art-composition.js";
import { PLANTING_SITES } from "../../frontend/features/plants/forest/composition.js";
import { forestEnvironment } from "../../frontend/features/plants/forest/environment.js";

test("固定插画预算，地表笔触不进入种植空地和透光通道",()=>{
  const marks=buildGroundStrokes();assert.deepEqual(marks,buildGroundStrokes());assert.ok(marks.length>0&&marks.length<=GROUND_STROKE_BUDGET);
  for(const mark of marks){
    assert.ok(mark.x+mark.length<550||mark.x-mark.length>680);
    assert.ok(PLANTING_SITES.every(site=>Math.abs(site.x-mark.x)>site.rx+mark.length+6||Math.abs(site.y-mark.y)>site.ry+6));
  }
  for(const site of PLANTING_SITES){const path=soilPath(site);assert.ok(path.startsWith("M")&&path.endsWith("Z")&&!path.includes("NaN"));}
  assert.equal(PLANT_ART_VIEW.y+PLANT_ART_VIEW.height*PLANT_ART_ANCHOR,0);
});
test("业务植株新增材质共享昼夜与季节环境",()=>{
  const night=forestEnvironment({instant:new Date("2026-07-15T22:00:00+08:00")});
  const day=forestEnvironment({instant:new Date("2026-07-15T12:30:00+08:00")});
  for(const key of ["leafTip","petal","petalLight"] as const){
    assert.notEqual(day[key],night[key]);
    for(const color of [day[key],night[key]])assert.match(color,/^rgb\(\d+, \d+, \d+\)$/);
  }
});
