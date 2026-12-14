import assert from "node:assert/strict";
import { it } from "node:test";
import { windNoise,windShift,approachWindClimate } from "../../frontend/features/plants/forest/wind-temporal.js";
import { WIND_REGIONS,WIND_MAX_SHIFT } from "../../frontend/features/plants/forest/canopy-wind-field.js";
it("smooth deterministic noise joins continuously, remains bounded and varies with seed",()=>{
  for(let i=-10;i<100;i++){
    assert.ok(Math.abs(windNoise(i-.0001,2)-windNoise(i+.0001,2))<1e-6);
    assert.ok(Math.abs(windNoise(i+.48,2))<=1);
  }
  assert.notEqual(windNoise(1.4,2),windNoise(1.4,3));
  for(const region of WIND_REGIONS)for(let t=0;t<60;t+=.037){
    const frame={time:t,rain:.7,direct:0,seed:1,gust:[t%8,8,1,1] as const};
    const [x,y]=windShift(region,frame);
    assert.ok(Math.abs(x)<=WIND_MAX_SHIFT&&Math.abs(y)<=WIND_MAX_SHIFT);
    assert.deepEqual(windShift(region,{...frame,blend:0}),[x*0,y*0]);
  }
});
it("climate converges without overshoot",()=>{
  let v=0;
  for(let i=0;i<120;i++){const next=approachWindClimate(v,1,1/24);assert.ok(next>=v&&next<=1);v=next;}
  assert.ok(v>.98);
  assert.equal(approachWindClimate(v,0,0),v);
});
