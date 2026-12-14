import assert from "node:assert/strict";
import { it } from "node:test";
import { canopyAirOptics } from "../../frontend/features/plants/forest/canopy-air-optics.js";
const day={daylight:1,direct:.92,fog:.08,rain:0,warmGlow:0,lightX:.5};
it("soft light obeys daylight and weather while atmosphere remains alive",()=>{
  const clear=canopyAirOptics(day),night=canopyAirOptics({...day,daylight:0,direct:0,warmGlow:0}),rain=canopyAirOptics({...day,direct:.05,rain:.7,fog:.33}),fog=canopyAirOptics({...day,direct:.35,fog:.85});
  assert.equal(night.beam,0);assert.equal(night.dapple,0);
  assert.ok(night.nearAir>0&&night.farAir>0);
  assert.ok(clear.beam>rain.beam&&clear.dapple>rain.dapple);
  assert.ok(fog.farAir>clear.farAir&&fog.nearAir>clear.nearAir);
  assert.ok(clear.nearMotes>rain.nearMotes);
  assert.ok(canopyAirOptics({...day,lightX:0}).beamAngle<canopyAirOptics({...day,lightX:1}).beamAngle);
});
it("keeps every opacity bounded for all normalized climate combinations",()=>{
  for(let daylight=0;daylight<=1;daylight+=.1)for(let direct=0;direct<=1;direct+=.1)for(let fog=0;fog<=1;fog+=.1)for(let rain=0;rain<=1;rain+=.1){
    const {beamAngle,...opacities}=canopyAirOptics({daylight,direct,fog,rain,warmGlow:.5,lightX:.7});
    assert.ok(beamAngle>=-36&&beamAngle<=-22);
    for(const v of Object.values(opacities))assert.ok(Number.isFinite(v)&&v>=0&&v<=1);
    if(daylight===0)assert.equal(opacities.beam+opacities.dapple,0);
  }
});
