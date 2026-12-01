import assert from "node:assert/strict";
import test from "node:test";
import { AmbientCadence } from "../../../frontend/features/task-header/galaxy/effects/ambient-cadence.js";
import { EventDirector } from "../../../frontend/features/task-header/galaxy/effects/event-director.js";

test("decoration alternates active and quiet windows, freezes on hold and rests after a major event", () => {
  const cadence = new AmbientCadence(42), windows: { open: boolean; duration: number }[] = [];
  let open = cadence.canStart, since = 0;
  for (let i = 0; i < 6000; i++) {
    cadence.advance(.1, true);
    if (cadence.canStart === open) continue;
    windows.push({ open, duration: cadence.now - since }); since = cadence.now; open = cadence.canStart;
  }
  assert.ok(windows.length > 20);
  for (const window of windows) assert.ok(window.open ? window.duration >= 22 && window.duration <= 38.1 : window.duration >= 12 && window.duration <= 22.1);
  const held = { time: cadence.now, open: cadence.canStart };
  for (let i = 0; i < 200; i++) cadence.advance(60, false);
  assert.deepEqual({ time: cadence.now, open: cadence.canStart }, held);
  const rest = new AmbientCadence(42);
  rest.observeMajor(true); rest.advance(.1, true); rest.observeMajor(false);
  let elapsed = 0;
  while (!rest.canStart) { rest.advance(.1, true); elapsed += .1; }
  assert.ok(elapsed >= 4 && elapsed <= 8.1);
  assert.equal(rest.canStartMajor, false, "local details get a turn before the next major event");
  for (let i = 0; i < 61; i++) rest.advance(.1, true);
  assert.equal(rest.canStartMajor, true);
});

test("twelve minutes keep focal events separated, local kinds distinct and all event families reachable", () => {
  const director = new EventDirector(713), seen = new Set<string>(), families = new Set<string>(), hosts = new Set<string>();
  let previous = "", ended = -Infinity, starts = 0;
  for (let i = 0; i < 7200; i++) {
    const time = i / 10;
    const sources = ["app", "web", "productivity"].map(id => ({ id, time, available: true, visible: true,
      bodies: [{ id: `${id}-a`, readyCount: 0, hasRing: true, ocean: true }, { id: `${id}-b`, readyCount: 0, material: "verdant" as const }] }));
    director.update(sources, .1, i > 6000, false);
    const local = director.events.filter(event => event.kind !== "storm" && event.kind !== "comet");
    assert.equal(new Set(local.map(event => event.kind)).size, local.length, "different hosts do not mirror the same local spectacle");
    const majors = [...director.events.filter(event => event.kind === "comet").map(event => `comet/${event.seed}`),
      ...(director.distantEvent ? [`${director.distantEvent.kind}/${director.distantEvent.seed}`] : []),
      ...(director.tidalEvent ? [`tidal/${director.tidalEvent.seed}`] : [])];
    assert.ok(majors.length <= 1);
    const current = majors[0] ?? "";
    if (previous && current !== previous) { assert.equal(current, "", "focal events never switch on the same frame"); ended = time; }
    if (current && current !== previous) { assert.ok(time - ended >= 3.99, `rest of ${time - ended}s is too short`); starts++; families.add(current.split("/")[0]!); }
    for (const event of local) {
      if (seen.has(String(event.seed))) continue;
      seen.add(String(event.seed)); hosts.add(event.systemId);
      assert.equal(current, "", "new local spectacles wait for the focal event to finish");
    }
    previous = current;
  }
  assert.ok(starts > 10 && seen.size >= 12, `at least one local event per simulated minute: ${starts} focal events, ${seen.size} local events`); assert.equal(hosts.size, 3);
  for (const family of ["comet", "tidal", "wanderer", "echo", "vacuum", "supernova"]) assert.ok(families.has(family), family);
});

test("inspection defers local decoration while business reminders remain independent of quiet windows", () => {
  const director = new EventDirector(23), source = { id: "app", time: 0, available: true, bodies: [{ id: "task", readyCount: 0 }] };
  for (let i = 0; i < 1200; i++) {
    source.time = i / 10;
    director.update([source], .1, false, false, false, true);
    assert.deepEqual(director.events, []);
  }
  source.bodies[0]!.readyCount = 1;
  director.update([source], .1, false, false, false, true);
  assert.equal(director.events[0]?.kind, "storm");
});
