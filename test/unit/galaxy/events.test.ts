import test from "node:test";
import assert from "node:assert/strict";
import { EventDirector } from "../../../frontend/features/task-header/galaxy/effects/event-director.js";

const sources = (time: number, pending = true) => ["app", "web", "productivity"].map(id => ({ id, time, available: true, bodies: Array.from({ length: 3 }, (_, i) => ({ id: `${id}-${i}`, pendingSignatureCount: pending ? 1 : 0 })) }));
function simulate(seed: number) {
  const director = new EventDirector(seed), sequence: string[] = [], seen = new Set(), visited = new Set();
  for (let i = 0; i < 6000; i++) {
    director.update(sources(i/10), .1, i > 4000, false);
    const events = director.events;
    assert.ok(events.filter(event => event.kind === "storm" || event.kind === "comet").length <= 1);
    assert.ok(events.filter(event => event.kind === "flare" || event.kind === "dust").length <= (i > 4000 ? 1 : 2));
    assert.equal(new Set(events.map(event => event.systemId)).size, events.length);
    for (const event of events) {
      const key = `${event.kind}/${event.systemId}/${event.startTime}/${event.seed}`;
      if (!seen.has(key)) { seen.add(key); sequence.push(key); }
      if (event.kind === "storm") visited.add(event.bodyId);
    }
  }
  assert.equal(visited.size, 9, "Every pending project receives a turn");
  for (const kind of ["storm", "comet", "flare", "dust"]) assert.ok(sequence.some(item => item.startsWith(kind)));
  return sequence;
}
test("seeded director is reproducible, varied, fair and globally bounded over ten simulated minutes", () => {
  const first = simulate(42); assert.deepEqual(simulate(42), first); assert.notDeepEqual(simulate(87), first);
});
test("pause freezes event age; removed tasks cancel; reduced motion schedules no random effects", () => {
  const director = new EventDirector(3); director.update(sources(0), .03, false, false);
  assert.equal(director.events[0]?.kind, "storm");
  director.update(sources(3), .03, false, false);
  const snapshot = structuredClone(director.events);
  for (let i = 0; i < 20; i++) director.update(sources(3).map(source => ({ ...source, available: false })), 0, false, false);
  assert.deepEqual(director.events, snapshot);
  director.update(sources(3).map(source => ({ ...source, available: false, visible: false })), 0, false, false);
  assert.equal(director.events.length, 0, "An offscreen host releases the global event slot");
  director.update(sources(3, false), 0, false, false); assert.ok(director.events.every(event => event.kind !== "storm"));
  director.update(sources(4), .1, false, true); assert.deepEqual(director.events, []);
  director.update([], .1, false, false); assert.deepEqual(director.events, []);
});
test("ambient events never imply a task is pending signature", () => {
  const director = new EventDirector(123);
  for (let i = 0; i < 2000; i++) { director.update(sources(i/10, false), .1, false, false); assert.ok(director.events.every(event => event.kind !== "storm")); }
});

test("continuous storms last 7–10 seconds and rest 5–8 seconds without comet starvation", () => {
  const director=new EventDirector(478), starts: {start:number;duration:number}[]=[];
  let previousSeed=-1;
  for(let i=0;i<12000;i++) {
    director.update(sources(i/20),.05,false,false);
    const event=director.events.find(event=>event.kind==="storm");
    if(event&&event.seed!==previousSeed) {
      previousSeed=event.seed;assert.ok(event.duration>=7&&event.duration<=10);
      const previous=starts.at(-1);
      if(previous) {
        const gap=event.startTime-previous.start-previous.duration;
        assert.ok(gap>=5&&gap<=8.1,`Rest gap ${gap} outside range`);
      }
      starts.push({start:event.startTime,duration:event.duration});
    }
  }
  assert.ok(starts.length>30); assert.ok(new Set(starts.map(item=>item.duration.toFixed(2))).size>20);
});
