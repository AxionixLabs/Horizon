import assert from "node:assert/strict";
import { it } from "node:test";
import { DEW_ANCHORS,dewPosition,createDewProjection,approachDew,dewOpacity,dripAnchors } from "../../frontend/features/plants/forest/dew-optics.js";
import { WIND_REGIONS,windSpatialWeight } from "../../frontend/features/plants/forest/canopy-wind-field.js";
import { windShift } from "../../frontend/features/plants/forest/wind-temporal.js";
it("anchors remain bounded and inverse sampling stays attached",()=>{
  for(const anchor of DEW_ANCHORS){
    assert.ok(WIND_REGIONS.some(region=>windSpatialWeight(region,anchor.x,anchor.y)>0));
    for(let t=0;t<15;t+=.071){
      const frame={time:t,rain:.7,seed:.8,blend:1,gust:[t,7,1,1] as const};
      const point=dewPosition(anchor,frame);
      assert.ok(Math.abs(point.x-anchor.x)<=9&&Math.abs(point.y-anchor.y)<=9);
      let dx=0,dy=0;
      for(const region of WIND_REGIONS){const weight=windSpatialWeight(region,point.x,point.y),shift=windShift(region,frame);dx+=weight*shift[0];dy+=weight*shift[1];}
      assert.ok(Math.hypot(point.x-dx-anchor.x,point.y-dy-anchor.y)<.02);
    }
  }
});
it("keeps a bounded long drying tail and reuses unique drip anchors",()=>{
  assert.ok(approachDew(0,.7,3)>.6);
  assert.ok(approachDew(1,0,8)>.9);
  assert.equal(dewOpacity(0,1),0);
  for(let seed=0;seed<1000;seed++){
    const picks=dripAnchors({id:1,kind:"drip",duration:5000,x:600,y:250,direction:1,strength:1,seed});
    assert.ok(picks.length>=1&&picks.length<=2);
    assert.equal(new Set(picks.map(p=>p.id)).size,picks.length);
  }
});

it("shares one frame projection across all anchors without changing positions",()=>{
  for(let i=0;i<120;i++){
    const frame={time:i/24,rain:.6,seed:.8,blend:1,gust:[i/24,7,1,1] as const};
    const project=createDewProjection(frame);
    for(const anchor of DEW_ANCHORS)assert.deepEqual(project(anchor),dewPosition(anchor,frame));
  }
});
