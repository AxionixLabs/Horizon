import assert from "node:assert/strict";
import { it } from "node:test";
import { presenceResponse } from "../../frontend/features/plants/forest/forest-presence.js";
it("keeps the interaction local, bounded, finite and symmetric",()=>{
  const origin={x:500,y:300};
  for(const kind of ["mote","firefly","plant"] as const){
    const far=presenceResponse(origin,{x:0,y:0},kind);
    assert.equal(far.weight,0);
    const near=presenceResponse(origin,{x:480,y:300},kind);
    const opposite=presenceResponse(origin,{x:520,y:300},kind);
    assert.ok(near.weight>0&&near.weight<=1);
    assert.equal(near.x,-opposite.x);
    assert.ok(Math.abs(near.angle+opposite.angle)<1e-9);
    assert.ok(Math.abs(near.x)<=24&&Math.abs(near.angle)<=2.8);
    const exact=presenceResponse(origin,origin,kind);
    assert.ok(Number.isFinite(exact.x)&&Number.isFinite(exact.y)&&Number.isFinite(exact.angle));
    assert.equal(exact.x,0);assert.equal(exact.y,0);
  }
});
