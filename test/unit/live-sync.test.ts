import assert from "node:assert/strict";
import { it } from "node:test";
import { startLiveSync, type SyncHost, type SyncEvents, type SyncState } from "../../frontend/shared/live-sync.js";

function fixture(stream = false) {
  let time = 0, visible = true, online = true, paused = false, reads = 0, fail = false, closes = 0;
  let wake = () => {}, ready = () => {}, events: SyncEvents | undefined;
  let release: (() => void) | undefined;
  const jobs = new Map<() => void, number>(), states: SyncState[] = [];
  const host: SyncHost = { active: () => visible, online: () => online, now: () => time,
    later(callback, delay) { jobs.set(callback, time + delay); return () => { jobs.delete(callback); }; },
    listen(callback) { wake = callback; return () => { wake = () => {}; }; } };
  const stop = startLiveSync({ host, paused: () => paused, status: state => states.push(state), subscribeReady(callback) { ready = callback; return () => { ready = () => {}; }; },
    async refresh() { reads++; if (release) await new Promise<void>(resolve => { release = resolve; }); if (fail) throw new Error("offline"); },
    ...(stream ? { connect(callbacks: SyncEvents) { events = callbacks; return () => { closes++; }; } } : {}),
  });
  return { stop, states, jobs, get reads() { return reads; }, get closes() { return closes; }, get events() { return events!; },
    async advance(milliseconds: number) {
      const end = time + milliseconds;
      for (let guard = 0; guard < 100; guard++) {
        const next = [...jobs.entries()].sort((a, b) => a[1] - b[1])[0];
        if (!next || next[1] > end) break;
        time = next[1]; jobs.delete(next[0]); next[0](); await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
      }
      time = end;
    },
    visibility(value: boolean) { visible = value; wake(); }, network(value: boolean) { online = value; wake(); }, focus() { wake(); },
    pause(value: boolean) { paused = value; if (!value) ready(); }, fail(value: boolean) { fail = value; },
    block() { release = () => {}; }, unblock() { release?.(); release = undefined; },
  };
}

it("polls visible pages, coalesces focus, pauses offline/hidden and releases timers", async () => {
  const f = fixture(); await f.advance(0); assert.equal(f.reads, 1);
  f.focus(); f.focus(); await f.advance(0); assert.equal(f.reads, 1);
  await f.advance(15000); assert.equal(f.reads, 2);
  f.visibility(false); await f.advance(120000); assert.equal(f.reads, 2); assert.equal(f.states.at(-1), "paused");
  f.visibility(true); await f.advance(0); assert.equal(f.reads, 3);
  f.network(false); await f.advance(60000); assert.equal(f.reads, 3);
  f.network(true); await f.advance(0); assert.equal(f.reads, 4);
  f.stop(); assert.equal(f.jobs.size, 0); f.focus(); await f.advance(120000); assert.equal(f.reads, 4);
});

it("backs off failed reads and defers changes during an interaction", async () => {
  const f = fixture(); f.fail(true); await f.advance(0);
  assert.equal(f.states.at(-1), "retrying"); await f.advance(15000); assert.equal(f.reads, 2);
  await f.advance(29999); assert.equal(f.reads, 2); await f.advance(1); assert.equal(f.reads, 3);
  f.fail(false); f.pause(true); await f.advance(60000); assert.equal(f.reads, 3);
  f.pause(false); await f.advance(0); assert.equal(f.reads, 4); assert.equal(f.states.at(-1), "polling");
  f.stop();
});

it("merges bursts into one in-flight read and retains an invalidation received during that read", async () => {
  const f = fixture(true); f.events.open(); await f.advance(0);
  f.block(); f.events.change(); f.events.change(); await f.advance(250); assert.equal(f.reads, 2);
  f.events.change(); f.events.change(); await f.advance(250); assert.equal(f.reads, 2);
  f.unblock(); await Promise.resolve(); await Promise.resolve(); await f.advance(250); assert.equal(f.reads, 3);
  f.stop();
});

it("uses SSE with polling fallback, reconnects and closes the stream on hide/stop", async () => {
  const f = fixture(true); f.events.open(); await f.advance(0);
  await f.advance(15000); f.events.heartbeat(); await f.advance(15000); f.events.heartbeat();
  const count = f.reads; await f.advance(15000); f.events.heartbeat(); assert.equal(f.reads, count);
  f.events.error(); assert.equal(f.closes, 1); assert.equal(f.states.at(-1), "polling");
  await f.advance(15000); assert.equal(f.reads, count + 1);
  f.events.open(); await Promise.resolve(); f.visibility(false); assert.equal(f.closes, 2);
  f.visibility(true); await f.advance(0); f.stop(); assert.equal(f.closes, 3);
});

it("does not let a focus event discard an already queued invalidation after a recent read", async () => {
  const f = fixture(true); f.events.open(); await f.advance(0);
  await f.advance(100); f.events.change(); f.focus(); await f.advance(0);
  assert.equal(f.reads, 2); f.stop();
});

it("rechecks promptly when connectivity returns while the previous read is still failing", async () => {
  const f = fixture(); f.fail(true); f.block(); await f.advance(0);
  f.network(false); f.network(true); await f.advance(0);
  f.unblock(); await Promise.resolve(); await Promise.resolve();
  f.fail(false); await f.advance(250);
  assert.equal(f.reads, 2); assert.equal(f.states.at(-1), "polling"); f.stop();
});

it("keeps reading during sustained invalidations instead of waiting for a quiet gap", async () => {
  const f = fixture(true); f.events.open(); await f.advance(0);
  try {
    for (let i = 0; i < 20; i++) { f.events.change(); await f.advance(100); }
    assert.ok(f.reads >= 6, "continuous activity must not postpone the first scheduled read");
  } finally { f.stop(); }
});

it("rechecks a read that spans an interaction even when the interaction ends before the response", async () => {
  const f = fixture(); f.block(); await f.advance(0);
  try {
    f.pause(true); f.pause(false);
    f.unblock(); await Promise.resolve(); await Promise.resolve(); await f.advance(250);
    assert.equal(f.reads, 2, "a response captured before the interaction requires a fresh read");
  } finally { f.stop(); }
});

it("does not let change events or focus bypass failed-read backoff", async () => {
  const f = fixture(true); f.fail(true); f.events.open(); await f.advance(0);
  try {
    for (let i = 0; i < 10; i++) { f.events.change(); f.focus(); await f.advance(1000); }
    assert.equal(f.reads, 1);
    await f.advance(5000); assert.equal(f.reads, 2);
  } finally { f.stop(); }
});

it("reads within 500ms when a stream connects without ever becoming ready", async () => {
  const f = fixture(true);
  try {
    await f.advance(499); assert.equal(f.reads, 0);
    await f.advance(1); assert.equal(f.reads, 1); assert.equal(f.states.at(-1), "polling");
    await f.advance(60000); assert.ok(f.closes >= 1, "a silent stream must be replaced");
  } finally { f.stop(); }
});

it("respects backoff when an SSE connection reopens but still recovers promptly after offline", async () => {
  const f = fixture(true); f.fail(true); f.events.open(); await f.advance(0);
  try {
    await f.advance(1000); f.events.open(); await f.advance(1000);
    assert.equal(f.reads, 1); assert.equal(f.states.at(-1), "retrying");
    f.network(false); f.fail(false); f.network(true); await f.advance(0);
    assert.equal(f.reads, 2);
  } finally { f.stop(); }
});

it("keeps hourly background suspension free of polling and reconnects exactly once on resume", async () => {
  const f = fixture(true); f.events.open(); await f.advance(0);
  try {
    f.visibility(false); await f.advance(3600000);
    assert.equal(f.reads, 1); assert.equal(f.closes, 1); assert.equal(f.jobs.size, 0);
    f.visibility(true); f.focus(); f.events.open(); await f.advance(0);
    assert.equal(f.reads, 2); assert.equal(f.closes, 1);
  } finally { f.stop(); }
});

it("does not revive timers or publish status when a pending read completes after disposal", async () => {
  const f = fixture(true); f.block(); f.events.open(); await f.advance(0);
  f.stop(); const stateCount = f.states.length;
  f.unblock(); await Promise.resolve(); await Promise.resolve();
  f.events.change(); f.events.error(); f.events.open(); await f.advance(3600000);
  assert.equal(f.jobs.size, 0); assert.equal(f.states.length, stateCount); assert.equal(f.reads, 1); assert.equal(f.closes, 1);
});

it("keeps one scheduler and the 60-second safety poll throughout an hour of healthy heartbeats", async () => {
  const f = fixture(true); f.events.open(); await f.advance(0);
  try {
    for (let i = 0; i < 360; i++) { await f.advance(10000); f.events.heartbeat(); }
    assert.equal(f.reads, 61); assert.equal(f.closes, 0); assert.equal(f.jobs.size, 1);
  } finally { f.stop(); }
  assert.equal(f.jobs.size, 0);
});
