import assert from "node:assert/strict";
import { it } from "node:test";
import { materialHarmony,groundWetOpacity } from "../../frontend/features/plants/forest/material-harmony.js";
import { canopyAirOptics } from "../../frontend/features/plants/forest/canopy-air-optics.js";
it("shares the light budget and never replaces leaf materials with a white veil",()=>{
  for(let d=0;d<=10;d++)for(let s=0;s<=10;s++)for(let f=0;f<=10;f++)for(let w=0;w<=10;w++){
    const e={daylight:d/10,direct:s/10,fog:f/10,warmGlow:w/10};
    const h=materialHarmony(e),air=canopyAirOptics({...e,rain:.5,lightX:.5});
    for(const v of Object.values(h))assert.ok(v>=0&&v<=1);
    assert.ok(groundWetOpacity({...e,wetness:1})<=.06+1e-12);
    assert.equal(groundWetOpacity({...e,wetness:0}),0);
    assert.ok(air.beam<=.58&&air.dapple<=.2);
    if(d===0)assert.equal(air.beam+air.dapple,0);
  }
  const day={daylight:1,direct:1,fog:0,warmGlow:0};
  assert.ok(materialHarmony(day).warmthScale<1);
  assert.ok(groundWetOpacity({...day,wetness:1,fog:1})<groundWetOpacity({...day,wetness:1}));
});
