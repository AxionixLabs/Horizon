import assert from "node:assert/strict";
import { it } from "node:test";
import { EVENT_DEPTH_BLOB,EVENT_TRUNKS,EVENT_LEAF_EDGES,supportsEventDepth,eventDepth,eventDepthOpacity } from "../../frontend/features/plants/forest/canopy-event-depth.js";
import type { ForestEvent } from "../../frontend/features/plants/forest/forest-events.js";
it("locks decoration masks to the artwork and keeps their polygons inside scene",()=>{
  assert.equal(supportsEventDepth(EVENT_DEPTH_BLOB),true);
  assert.equal(supportsEventDepth("other"),false);
  assert.equal(EVENT_TRUNKS.length,8);
  for(const polygon of [...EVENT_TRUNKS,...EVENT_LEAF_EDGES]){
    assert.ok(polygon.length>=3);
    for(const [x,y] of polygon)assert.ok(x>=0&&x<=1200&&y>=0&&y<=600);
  }
});
it("places visitors in a stable depth without duplicating events",()=>{
  const e:ForestEvent={id:1,kind:"butterfly",duration:8000,x:600,y:250,direction:1,strength:1,seed:3};
  assert.equal(eventDepth(e),"middle");assert.equal(eventDepth({...e,kind:"drip"}),"near");
  let near=0,middle=0;
  for(let seed=0;seed<1000;seed++){
    const event={...e,kind:"leaf" as const,seed},depth=eventDepth(event);
    assert.equal(eventDepth(event),depth);
    if(depth==="near")near++;else middle++;
    assert.ok(eventDepthOpacity(event,depth)>0&&eventDepthOpacity(event,depth)<=1);
  }
  assert.ok(near>150&&middle>500);
});
