import assert from "node:assert/strict";
import { it } from "node:test";
import { approachLeafClimate,leafSurfaceCoefficients,leafSurfaceGain,leafTransmission,leafChannelGain,velvetDiffuseGain,LEAF_SURFACE_LIMITS } from "../../frontend/features/plants/forest/leaf-surface.js";
const dry={wetness:0,daylight:1,direct:.8,lightX:.5},wet={...dry,wetness:1};
const leaf={x:135,id:"left-leaf"};
it("keeps neutral pixels unchanged and bounds the material response",()=>{
  assert.deepEqual(leafSurfaceCoefficients(undefined,leaf,0),[0,0,0,0]);
  const [dark,sheen]=leafSurfaceCoefficients(wet,leaf,2);
  assert.ok(dark>0&&sheen>0);
  assert.equal(leafSurfaceGain(.8,.8,.8,dark,sheen),1);
  assert.equal(leafSurfaceGain(.8,.3,.2,dark,sheen),1);
  assert.ok(leafSurfaceGain(.12,.31,.28,dark,sheen)<1);
  for(let r=0;r<=1;r+=.05)for(let g=0;g<=1;g+=.05)for(let b=0;b<=1;b+=.05){
    const gain=leafSurfaceGain(r,g,b,LEAF_SURFACE_LIMITS.darken,LEAF_SURFACE_LIMITS.sheen);
    assert.ok(gain>=1-LEAF_SURFACE_LIMITS.darken&&gain<=1+LEAF_SURFACE_LIMITS.sheen);
  }
  assert.ok(leafSurfaceCoefficients(wet,{x:251,id:"left-crown"},2)[0]<dark);
  assert.ok(leafSurfaceCoefficients(wet,leaf,4)[1]>leafSurfaceCoefficients(wet,leaf,-4)[1]);
});
it("wetting is faster than drying and weather changes are continuous",()=>{
  const afterRain=approachLeafClimate(dry,wet,1),afterDry=approachLeafClimate(wet,dry,1);
  assert.ok(afterRain.wetness>1-afterDry.wetness);
  assert.ok(afterDry.wetness>.85);
  assert.deepEqual(approachLeafClimate(dry,wet,0),dry);
});

it("warm transmission is directional, daylight-gated and pigment selective",()=>{
  const lit=leafSurfaceCoefficients(dry,leaf,-5)[2];
  assert.ok(lit>0&&lit<=LEAF_SURFACE_LIMITS.transmission);
  assert.ok(lit>leafSurfaceCoefficients(dry,leaf,5)[2]);
  assert.equal(leafSurfaceCoefficients({...dry,daylight:0},leaf,-5)[2],0);
  assert.equal(leafSurfaceCoefficients({...dry,direct:0},leaf,-5)[2],0);
  assert.equal(leafTransmission(.6,.6,.6,lit),0);
  assert.equal(leafTransmission(.8,.3,.2,lit),0);
  assert.equal(leafTransmission(.1,.3,.8,lit),0);
  const tint=leafTransmission(.22,.57,.31,lit);assert.ok(tint>0);
  assert.ok(leafChannelGain(1,tint,0)>leafChannelGain(1,tint,1));
  assert.ok(leafChannelGain(1,tint,1)>leafChannelGain(1,tint,2));
  for(let r=0;r<=10;r++)for(let g=0;g<=10;g++)for(let b=0;b<=10;b++){
    const gain=leafSurfaceGain(r/10,g/10,b/10,.072,.14),t=leafTransmission(r/10,g/10,b/10,.065);
    for(let c=0;c<3;c++){const value=leafChannelGain(gain,t,c);assert.ok(value>=.928&&value<=1.14);}
  }
});

it("velvet understory has restrained gloss and broad midtone scattering",()=>{
  const fern={x:leaf.x,id:"front-fern"};
  const wax=leafSurfaceCoefficients(wet,leaf,3),matte=leafSurfaceCoefficients(wet,fern,3);
  assert.ok(matte[1]<=wax[1]*.23+1e-12);
  assert.ok(matte[2]<=wax[2]*.40+1e-12);
  assert.ok(matte[3]>0&&matte[3]<=LEAF_SURFACE_LIMITS.velvet);
  assert.equal(wax[3],0);
  assert.equal(leafSurfaceCoefficients({...wet,daylight:0},fern,3)[3],0);
  assert.equal(velvetDiffuseGain(.5,.5,.5,.048),0);
  assert.equal(velvetDiffuseGain(0,0,0,.048),0);
  assert.equal(velvetDiffuseGain(.92,1,.94,.048),0);
  assert.ok(velvetDiffuseGain(.12,.35,.28,.048)>0);
});
