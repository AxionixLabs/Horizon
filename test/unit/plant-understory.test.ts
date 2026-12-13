import assert from "node:assert/strict";
import test from "node:test";
import { UNDERSTORY,buildUnderstory,UNDERSTORY_BUDGET } from "../../frontend/features/plants/forest/art-composition.js";
import { PLANTING_SITES } from "../../frontend/features/plants/forest/composition.js";
import { forestEnvironment } from "../../frontend/features/plants/forest/environment.js";

test("静态叶形控制点保护所有种植区且批次预算固定",()=>{
  assert.deepEqual(UNDERSTORY,buildUnderstory());
  assert.ok(UNDERSTORY.roots.length<=UNDERSTORY_BUDGET);
  assert.ok(UNDERSTORY.leafBounds.length>0&&UNDERSTORY.leafBounds.length<=UNDERSTORY_BUDGET*8);
  assert.equal(UNDERSTORY.batches.flat().length,10);
  assert.equal(UNDERSTORY.veins.length,2);
  for(const b of UNDERSTORY.leafBounds)for(const s of PLANTING_SITES)
    assert.ok(b.left>=s.x+s.rx+2||b.right<=s.x-s.rx-2||b.top>=s.y+s.ry+2||b.bottom<=s.y-s.ry-2);
});
test("空气透视随昼夜和雾气变化",()=>{
  const instant=new Date("2026-07-15T12:30:00+08:00");
  const clear=forestEnvironment({instant,weather:"clear"});
  const fog=forestEnvironment({instant,weather:"fog"});
  const night=forestEnvironment({instant:new Date("2026-07-15T22:00:00+08:00"),weather:"clear"});
  for(const key of ["air","distant"] as const){
    assert.notEqual(clear[key],fog[key]);assert.notEqual(clear[key],night[key]);
    for(const e of [clear,fog,night])assert.match(e[key],/^rgb\(\d+, \d+, \d+\)$/);
  }
});
