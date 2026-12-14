import assert from "node:assert/strict";
import { it } from "node:test";
import { advanceWindClock } from "../../frontend/features/plants/forest/wind-temporal.js";
it("keeps target cadence at common refresh rates and never replays missed frames",()=>{
  for(const hz of [60,90,120,144])for(const fps of [12,24]){
    let last:number|null=null,deadline:number|null=null,count=0;
    for(let i=0;i<hz*10;i++){const now=i*1000/hz,step=advanceWindClock(now,last,deadline,1000/fps);if(step){last=now;deadline=step.deadline;count++;}}
    assert.ok(Math.abs(count-fps*10)<=1);
    const step=advanceWindClock(60000,last,deadline,1000/fps)!;
    assert.ok(step.delta<=.25&&step.deadline>60000);
  }
});
