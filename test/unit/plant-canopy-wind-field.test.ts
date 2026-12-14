import assert from "node:assert/strict";
import { it } from "node:test";
import { WIND_REGIONS,WIND_MAX_SHIFT,WIND_FRAME_MS,WIND_RENDER_SIZE,WIND_FRAGMENT,supportsCanopyWind } from "../../frontend/features/plants/forest/canopy-wind-field.js";
import { CANOPY_ART,CANOPY_SITES } from "../../frontend/features/plants/forest/illustration-layout.js";
it("locks the wind field to the selected composition and bounds rendering",()=>{
  assert.equal(supportsCanopyWind(CANOPY_ART.gitBlob),true);
  assert.equal(supportsCanopyWind("other"),false);
  assert.equal(WIND_REGIONS.length,5);
  assert.deepEqual(WIND_RENDER_SIZE,{width:1200,height:600});
  assert.equal(WIND_FRAME_MS,1000/24);
  for(const region of WIND_REGIONS){
    assert.ok(region.amplitude<=WIND_MAX_SHIFT);
    assert.ok(region.x+region.rx<500||region.x-region.rx>680);
  }
  assert.equal(WIND_FRAGMENT.match(/texture2D\(/g)?.length,1);
  assert.equal(WIND_FRAGMENT.match(/protection\*=smoothstep/g)?.length,CANOPY_SITES.length);
  assert.ok(WIND_FRAGMENT.includes("protection*edge"));
});
