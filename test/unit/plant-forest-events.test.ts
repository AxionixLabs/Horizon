import assert from "node:assert/strict";
import { it } from "node:test";
import { eligibleForestEvents,forestEventRest,nextForestEvent,hasRecentRain,RAIN_MEMORY_MS,rareForestEvent } from "../../frontend/features/plants/forest/forest-events.js";

const day={daylight:1,direct:.9,rain:0,firefly:0};
const night={daylight:0,direct:0,rain:0,firefly:1};
const rain={daylight:.7,direct:.04,rain:.7,firefly:.2};
it("selects only climate-appropriate decorative events and caps repeated kinds",()=>{
  assert.deepEqual(eligibleForestEvents(day),["gust","leaf","sunbreak","butterfly"]);
  assert.deepEqual(eligibleForestEvents(night),["gust","leaf","firefly"]);
  assert.deepEqual(eligibleForestEvents(rain),["gust","leaf"]);
  for(const climate of [day,night,rain])for(const prior of eligibleForestEvents(climate)){
    for(const value of [0,.2,.5,.8,.99999]){
      const event=nextForestEvent(climate,2,prior,()=>value);
      assert.ok(eligibleForestEvents(climate).includes(event.kind));
      if(climate!==rain)assert.notEqual(event.kind,prior);
      assert.notEqual(nextForestEvent(climate,3,prior,()=>value,3,2).kind,prior);
      assert.ok(event.duration>=4200&&event.duration<=10500);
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

it("allows rare visitors only under their climate and spacing constraints",()=>{
  assert.equal(hasRecentRain(null,100),false);
  assert.equal(hasRecentRain(100,99),false);
  assert.equal(hasRecentRain(100,100+RAIN_MEMORY_MS-1),true);
  assert.equal(hasRecentRain(100,100+RAIN_MEMORY_MS),false);
  assert.ok(eligibleForestEvents({...day,recentRain:true}).includes("drip"));
  assert.ok(!eligibleForestEvents({...rain,recentRain:true}).includes("drip"));
  assert.equal(nextForestEvent(day,1,undefined,()=>.9999).kind,"butterfly");
  assert.equal(nextForestEvent({...day,recentRain:true},2,undefined,()=>.9999).kind,"drip");
  for(const climate of [day,night,{...day,recentRain:true}])for(const n of [0,1,2]){
    assert.equal(rareForestEvent(nextForestEvent(climate,3,undefined,()=>.9999,n).kind),false);
  }
});

it("avoids forced alternation in a narrow weather pool without allowing three repeats",()=>{
  for(const climate of [rain,{daylight:.8,direct:.1,rain:0,firefly:.05}]){
    let seed=123456,prior:ReturnType<typeof nextForestEvent>["kind"]|undefined,run=0,repeats=0;
    const random=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/2**32);
    for(let i=0;i<10000;i++){
      const next=nextForestEvent(climate,i,prior,random,3,run);
      if(next.kind===prior){repeats++;run++;}else run=1;
      assert.ok(run<=2);assert.ok(eligibleForestEvents(climate).includes(next.kind));prior=next.kind;
    }
    assert.ok(repeats>500&&repeats<3000,"repeat should be occasional, not dominant");
  }
});
