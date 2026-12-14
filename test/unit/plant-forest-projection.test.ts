import assert from "node:assert/strict";
import test from "node:test";
import { activeForestProjection,forestPlantHit } from "../../frontend/features/plants/forest/forest-projection.js";
import { PLANTING_SITES,FOREST_VIEW } from "../../frontend/features/plants/forest/composition.js";
import { CANOPY_SITES } from "../../frontend/features/plants/forest/illustration-layout.js";
import { canopyOcclusion } from "../../frontend/features/plants/forest/canopy-occlusion.js";
import { PLANT_ART_ANCHOR } from "../../frontend/features/plants/forest/art-composition.js";

test("新旧森林共享位置 ID，命中投影与遮挡投影一致",()=>{
  for(const old of PLANTING_SITES){
    const legacy=forestPlantHit(old.id,"legacy"),canopy=forestPlantHit(old.id,"canopy");
    assert.deepEqual(legacy.site,old);
    assert.deepEqual(canopy.site,CANOPY_SITES.find(s=>s.id===old.id));
    assert.deepEqual(canopy.frame,canopyOcclusion(old.id).frame);
    for(const {site,frame} of [legacy,canopy]){
      assert.equal(frame.left,site.x/FOREST_VIEW.width*100);
      assert.equal(frame.top,site.y/FOREST_VIEW.height*100);
      assert.ok(Math.abs(frame.y+frame.height*PLANT_ART_ANCHOR-site.y)<1e-9);
    }
  }
});
test("正式默认新版森林；未就绪或失败使用兼容投影",()=>{
  assert.equal(activeForestProjection("loading"),"legacy");
  assert.equal(activeForestProjection("failed"),"legacy");
  assert.equal(activeForestProjection("ready"),"canopy");
});
