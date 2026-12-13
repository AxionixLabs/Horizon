import assert from "node:assert/strict";
import test from "node:test";
import { CANOPY_ART,CANOPY_SITES } from "../../frontend/features/plants/forest/illustration-layout.js";
import { CANOPY_OCCLUSION,OCCLUSION_ART_BLOB,canopyOcclusion,assertCanopyOcclusion } from "../../frontend/features/plants/forest/canopy-occlusion.js";
import { embeddedPlantFrame } from "../../frontend/features/plants/forest/illustration-botanical.js";

test("原画身份、六处叶缘与下半部遮挡范围",()=>{
  assert.equal(OCCLUSION_ART_BLOB,CANOPY_ART.gitBlob);
  assert.doesNotThrow(assertCanopyOcclusion);
  assert.deepEqual(Object.keys(CANOPY_OCCLUSION).sort(),CANOPY_SITES.map(s=>s.id).sort());
  for(const site of CANOPY_SITES){
    const o=canopyOcclusion(site.id);
    assert.deepEqual(o.frame,embeddedPlantFrame(site));
    assert.ok(o.fadeStart>=.8&&o.fadeEnd<=1&&o.fadeEnd>o.fadeStart);
    assert.ok(o.polygons.length>0&&o.polygons.length<=3);
    assert.ok(o.polygons.every(p=>!p.includes("NaN")&&p.split(" ").length>=3));
  }
});
