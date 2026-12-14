import assert from "node:assert/strict";
import { it } from "node:test";
import { toneEndpoints,toneFilter,sampleTone } from "../../frontend/features/plants/forest/light-adaptation.js";
it("preserves headroom, dark detail and monotonic tone across conditions",()=>{
  for(let d=0;d<=10;d++)for(let s=0;s<=10;s++)for(let f=0;f<=10;f++)for(let w=0;w<=10;w++){
    const e=toneEndpoints({daylight:d/10,direct:s/10,fog:f/10,warmGlow:w/10}),tone=toneFilter(e.black,e.white,1,0);
    assert.ok(tone.contrast>0&&tone.contrast<1);
    assert.ok(Math.abs(sampleTone(tone,0)-e.black)<.00002);
    assert.ok(Math.abs(sampleTone(tone,1)-e.white)<.00002);
    let prior=-1;
    for(let i=0;i<=255;i++){const v=sampleTone(tone,i/255);assert.ok(v>prior&&v<1);prior=v;}
  }
});
it("keeps brighter days and a modest shadow floor at night",()=>{
  const day=toneEndpoints({daylight:1,direct:1,fog:0,warmGlow:0});
  const night=toneEndpoints({daylight:0,direct:0,fog:0,warmGlow:0});
  assert.ok(day.white>night.white);
  assert.ok(night.black>day.black&&night.black<.03);
  assert.ok(day.white<1);
});
