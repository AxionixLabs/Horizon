import assert from "node:assert/strict";
import { test } from "node:test";
import { createFrameScheduler, type FrameDriver } from "../../../frontend/features/task-header/galaxy/runtime/frame-scheduler.js";
import { RenderBudget } from "../../../frontend/features/task-header/galaxy/runtime/render-budget.js";

function clock() {
  let id = 0;
  const frames = new Map<number, FrameRequestCallback>();
  const driver: FrameDriver = {
    frame(callback) { frames.set(++id, callback); return id; }, cancelFrame(key) { frames.delete(key); },
  };
  return { driver, frames,
    present(time: number) { const pending = [...frames.values()]; frames.clear(); for (const callback of pending) callback(time); },
  };
}

test("bursts of input merge into one presentation callback, including high-refresh screens", () => {
  for (const hz of [60, 120, 144, 240]) {
    const c = clock(), rendered: number[] = [], scheduler = createFrameScheduler(time => rendered.push(time), c.driver);
    for (let frame = 1; frame <= hz; frame++) {
      for (let event = 0; event < 50; event++) scheduler.request();
      assert.equal(c.frames.size, 1);
      c.present(frame * 1000 / hz);
    }
    assert.equal(rendered.length, hz); assert.equal(rendered.at(-1), 1000);
    assert.equal(c.frames.size, 0, "no callback continues when the scene becomes idle");
  }
});

test("cancel/dispose stop queued work, and reentrant requests run on the following frame", () => {
  const c = clock(); let count = 0;
  const scheduler = createFrameScheduler(() => { count++; scheduler.request(); }, c.driver);
  scheduler.request(); scheduler.cancel(); c.present(16); assert.equal(count, 0);
  scheduler.request(); c.present(32); assert.equal(count, 1); assert.equal(c.frames.size, 1);
  c.present(48); assert.equal(count, 2);
  scheduler.dispose(); scheduler.dispose(); scheduler.request(); c.present(64);
  assert.equal(count, 2); assert.equal(c.frames.size, 0);
});

test("normal workloads keep every display frame; one slow frame does not degrade quality", () => {
  for (const hz of [60, 120, 144]) {
    const budget = new RenderBudget();
    for (let i = 0; i < 300; i++) { assert.ok(budget.next(1000 / hz)); budget.sample(i === 150 ? 35 : 1); }
    assert.equal(budget.economy, false); assert.equal(budget.stride, 1);
  }
});

test("sustained pressure reduces detail before cadence; recovery has hysteresis", () => {
  const budget = new RenderBudget();
  for (let i = 0; i < 80 && !budget.economy; i++) { budget.next(1000 / 60); budget.sample(12); }
  assert.equal(budget.economy, true); assert.equal(budget.stride, 1);
  for (let i = 0; i < 24; i++) { budget.next(1000 / 60); budget.sample(12); }
  assert.equal(budget.stride, 2);
  assert.notEqual(budget.next(1000 / 60), budget.next(1000 / 60));
  for (let i = 0; i < 120; i++) budget.sample(1);
  assert.equal(budget.stride, 2, "brief relief must not cause flickering quality");
  for (let i = 0; i < 300; i++) budget.sample(1);
  assert.equal(budget.economy, false); assert.equal(budget.stride, 1);
});
