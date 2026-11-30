import assert from "node:assert/strict";
import { test } from "node:test";
import { createEffectStack } from "../../../frontend/features/task-header/galaxy/effects/registry.js";
import type { EffectFrame, GalaxyEffectDefinition } from "../../../frontend/features/task-header/galaxy/effects/types.js";

function frame() {
  const operations: string[] = [];
  const value: Omit<EffectFrame, "takeBudget"> = {
    context: { save: () => operations.push("save"), restore: () => operations.push("restore") } as unknown as CanvasRenderingContext2D,
    time: 4, delta: .02, reducedMotion: false, quality: "normal", width: 400, height: 200, scale: 1,
    star: { x: 200, y: 100, radius: 10, color: [200, 200, 200] }, bodies: [],
    orbits: [], projectOrbit: (_a, _r, result) => result,
  };
  return { value, operations };
}
test("effects share a bounded particle allowance across all layers and reset each frame", () => {
  const claimed: number[] = [], seen: number[] = [];
  const definitions: GalaxyEffectDefinition[] = (["background", "corona", "foreground"] as const).map(layer => ({
    id: layer, layer, create: () => ({ render(frame) { claimed.push(frame.takeBudget(20)); seen.push(frame.time); } }),
  }));
  const stack = createEffectStack(definitions, "app", 1), f = frame();
  stack.begin(false);
  for (const layer of ["background", "corona", "foreground"] as const) stack.render(layer, f.value);
  assert.deepEqual(claimed, [20, 20, 8]); assert.deepEqual(seen, [4, 4, 4]);
  assert.deepEqual(f.operations, ["save", "restore", "save", "restore", "save", "restore"]);
  stack.begin(true); stack.render("background", f.value); stack.render("corona", f.value);
  assert.deepEqual(claimed.slice(3), [20, 4]);
});
test("effect exceptions restore canvas state; cleanup continues and is idempotent", () => {
  const disposed: string[] = [];
  const stack = createEffectStack([
    { id: "bad", layer: "foreground", create: () => ({ render() { throw new Error("draw"); }, dispose() { disposed.push("bad"); throw new Error("dispose"); } }) },
    { id: "good", layer: "foreground", create: () => ({ render() {}, dispose() { disposed.push("good"); } }) },
  ], "app", 1);
  const f = frame(); stack.begin(false);
  assert.throws(() => stack.render("foreground", f.value), /draw/);
  assert.deepEqual(f.operations, ["save", "restore"]);
  assert.throws(() => stack.dispose(), AggregateError); assert.deepEqual(disposed, ["bad", "good"]);
  assert.doesNotThrow(() => stack.dispose()); assert.doesNotThrow(() => stack.render("foreground", f.value));
});
test("a partial initialization failure cleans all constructed effects and preserves its cause", () => {
  const disposed: number[] = [];
  assert.throws(() => createEffectStack([
    { id: "one", layer: "background", create: () => ({ render() {}, dispose() { disposed.push(1); throw new Error("secondary"); } }) },
    { id: "two", layer: "foreground", create: () => ({ render() {}, dispose() { disposed.push(2); } }) },
    { id: "fail", layer: "foreground", create() { throw new Error("initialization"); } },
  ], "app", 1), /initialization/);
  assert.deepEqual(disposed, [1, 2]);
});

test("effect updates preserve unchanged state, replace only changed plugins and filter by system", () => {
  const seen: number[] = [], disposed: string[] = []; let created = 0;
  const stable: GalaxyEffectDefinition = { id: "stable", layer: "background", create: () => {
    created++; let position = 0;
    return { render() { seen.push(++position); }, dispose() { disposed.push("stable"); } };
  } };
  const targeted: GalaxyEffectDefinition = { id: "targeted", layer: "foreground", appliesTo: id => id === "productivity", create() { throw new Error("must not create for app"); } };
  const stack = createEffectStack([stable, targeted], "app", 1), f = frame();
  stack.begin(false); stack.render("background", f.value);
  assert.equal(stack.update([stable, targeted]), false);
  stack.begin(false); stack.render("background", f.value);
  assert.deepEqual(seen, [1, 2]); assert.equal(created, 1);
  assert.equal(stack.update([{ ...stable }]), true); assert.deepEqual(disposed, ["stable"]);
  assert.equal(created, 2); stack.dispose(); assert.deepEqual(disposed, ["stable", "stable"]);
});

test("failed effect replacement preserves existing instances and rejects duplicate IDs", () => {
  let calls = 0, released = 0;
  const stable: GalaxyEffectDefinition = { id: "stable", layer: "foreground", create: () => ({ render() { calls++; }, dispose() { released++; } }) };
  const broken: GalaxyEffectDefinition = { id: "broken", layer: "foreground", create() { throw new Error("replacement failed"); } };
  const stack = createEffectStack([stable], "app", 1), f = frame();
  assert.throws(() => stack.update([stable, broken]), /replacement failed/);
  assert.throws(() => stack.update([stable, stable]), /Duplicate/);
  stack.begin(false); stack.render("foreground", f.value);
  assert.equal(calls, 1); assert.equal(released, 0); stack.dispose(); assert.equal(released, 1);
});
