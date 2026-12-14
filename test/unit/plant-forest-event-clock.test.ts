import assert from "node:assert/strict";
import { it } from "node:test";
import { createForestEventClock,type ForestEventClock } from "../../frontend/features/plants/forest/forest-event-clock.js";
import type { ForestEvent } from "../../frontend/features/plants/forest/forest-events.js";
function fake(){
  let now=0,seq=0;const tasks=new Map<number,{at:number;callback:()=>void}>();
  const clock:ForestEventClock={now:()=>now,schedule(callback,delay){const id=++seq;tasks.set(id,{at:now+delay,callback});return()=>{tasks.delete(id);};}};
  return {clock,count:()=>tasks.size,advance(ms:number){const until=now+ms;while(true){const next=[...tasks].sort((a,b)=>a[1].at-b[1].at)[0];if(!next||next[1].at>until)break;tasks.delete(next[0]);now=next[1].at;next[1].callback();}now=until;}};
}
const day={daylight:1,direct:.9,rain:0,firefly:0},night={daylight:0,direct:0,rain:0,firefly:1};
it("cancels a daylight visitor immediately and restarts with a single timer",()=>{
  const f=fake(),events:(ForestEvent|null)[]=[];
  const clock=createForestEventClock(day,e=>events.push(e),f.clock,()=>.9999);
  clock.setActive(true);f.advance(3000);assert.equal(events.at(-1)?.kind,"butterfly");
  clock.update(night);assert.equal(events.at(-1),null);assert.equal(f.count(),1);
  f.advance(8500);assert.equal(events.at(-1)?.kind,"firefly");
  clock.setActive(false);assert.equal(events.at(-1),null);assert.equal(f.count(),0);
  f.advance(60000);assert.equal(events.at(-1),null);
  clock.setActive(true);assert.equal(f.count(),1);clock.dispose();assert.equal(f.count(),0);
});
