import assert from "node:assert/strict";
import { it } from "node:test";
import { eligibleForestEvents,forestEventRest,nextForestEvent } from "../../frontend/features/plants/forest/forest-events.js";

const day={daylight:1,direct:.9,rain:0,firefly:0};
const night={daylight:0,direct:0,rain:0,firefly:1};
const rain={daylight:.7,direct:.04,rain:.7,firefly:.2};
it("selects only climate-appropriate decorative events without repeating the prior kind",()=>{
  assert.deepEqual(eligibleForestEvents(day),["gust","leaf","sunbreak"]);
  assert.deepEqual(eligibleForestEvents(night),["gust","leaf","firefly"]);
  assert.deepEqual(eligibleForestEvents(rain),["gust","leaf"]);
  for(const climate of [day,night,rain])for(const prior of eligibleForestEvents(climate)){
    for(const value of [0,.2,.5,.8,.99999]){
      const event=nextForestEvent(climate,2,prior,()=>value);
      assert.ok(eligibleForestEvents(climate).includes(event.kind));
      assert.notEqual(event.kind,prior);
      assert.ok(event.duration>=4400&&event.duration<=10500);
      assert.ok(event.x>=260&&event.x<=940&&event.y>=140&&event.y<=375);
      assert.ok(event.strength>=.55&&event.strength<=1);
      assert.ok(event.direction===1||event.direction===-1);
    }
  }
});
it("uses bounded irregular rests rather than fixed repeating intervals",()=>{
  assert.equal(forestEventRest(true,()=>0),1200);
  assert.equal(forestEventRest(true,()=>.99999),3000);
  assert.equal(forestEventRest(false,()=>0),2500);
  assert.equal(forestEventRest(false,()=>.99999),8500);
});
