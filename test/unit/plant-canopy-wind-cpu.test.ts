import assert from "node:assert/strict";
import { it } from "node:test";
import { cpuWindWeight,cpuWindShift,CPU_WIND_FRAME_MS } from "../../frontend/features/plants/forest/canopy-wind-cpu.js";
import { WIND_REGIONS,WIND_MAX_SHIFT } from "../../frontend/features/plants/forest/canopy-wind-field.js";
import { CANOPY_SITES } from "../../frontend/features/plants/forest/illustration-layout.js";
it("preserves protected areas and bounds CPU animation",()=>{
  assert.equal(CPU_WIND_FRAME_MS,1000/12);
  for(const region of WIND_REGIONS){
    assert.ok(cpuWindWeight(region,region.x+.5,region.y+.5)>0);
    for(const s of CANOPY_SITES)assert.equal(cpuWindWeight(region,s.x,s.y),0);
    assert.equal(cpuWindWeight(region,600,300),0);
    assert.equal(cpuWindWeight(region,0,region.y),0);
    for(let t=0;t<10;t+=.13)for(const direction of [-1,1]){
      const [x,y]=cpuWindShift(region,{time:t,rain:.7,direct:0,seed:2,gust:[t,8,direction,1]});
      assert.ok(Math.abs(x)<=WIND_MAX_SHIFT&&Math.abs(y)<=WIND_MAX_SHIFT);
    }
  }
});
