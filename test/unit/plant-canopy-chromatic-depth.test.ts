import assert from "node:assert/strict";
import { it } from "node:test";
import { chromaticDepth,sampleChromaticDepth } from "../../frontend/features/plants/forest/chromatic-depth.js";
const clear={daylight:1,direct:.92,fog:.08,warmGlow:0,lightX:.5,near:"#173333",middle:"#315654",air:"#75a4a9",opening:"#d1e6ca",light:"#ffe6a0"};
it("keeps the opening clear, anchors the foreground and limits warmth to the opening",()=>{
  const m=chromaticDepth(clear),center=sampleChromaticDepth(m,.55,.43),front=sampleChromaticDepth(m,.15,.96);
  assert.ok(center.shade<front.shade);
  assert.ok(center.warm>front.warm);
  assert.equal(center.ground,0);
  assert.ok(front.ground>.07);
  const night=chromaticDepth({...clear,daylight:0,direct:0,warmGlow:0});
  assert.equal(sampleChromaticDepth(night,.55,.28).warm,0);
  assert.ok(sampleChromaticDepth(night,.15,.96).shade>front.shade);
  const fog=chromaticDepth({...clear,direct:.2,fog:.85});
  assert.ok(sampleChromaticDepth(fog,.55,.43).air>center.air);
});
it("retains a bounded composite budget across all conditions and positions",()=>{
  for(let day=0;day<=10;day++)for(let sun=0;sun<=10;sun++)for(let fog=0;fog<=10;fog++){
    const model=chromaticDepth({...clear,daylight:day/10,direct:sun/10,fog:fog/10,warmGlow:.5});
    for(const layer of Object.values(model))for(const s of layer.stops)assert.ok(s.opacity>=0&&s.opacity<=1);
    for(const x of [0,.25,.5,.75,1])for(const y of [0,.25,.5,.75,1]){
      const s=sampleChromaticDepth(model,x,y);
      assert.ok(s.coverage>=0&&s.coverage<.65);
    }
  }
});

it("concentrates fog in the opening and preserves lower foreground contrast",()=>{
  const fog=chromaticDepth({...clear,direct:.2,fog:1});
  const middle=sampleChromaticDepth(fog,.55,.41),lower=sampleChromaticDepth(fog,.55,.82),side=sampleChromaticDepth(fog,.10,.78);
  assert.ok(middle.air>.17);
  assert.equal(lower.air,0);assert.equal(side.air,0);
  assert.ok(fog.air.scaleY<1);
});
