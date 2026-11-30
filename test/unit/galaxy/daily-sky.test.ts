import assert from "node:assert/strict";
import test from "node:test";
import { beijingDay, dailySkyIndex } from "../../../frontend/features/task-header/galaxy/model/daily-sky.js";

test("daily skies use Beijing midnight across month, leap-day and year boundaries", () => {
  for (const date of ["2026-11-30", "2026-12-31", "2028-02-29"]) {
    const midnight = Date.parse(`${date}T16:00:00Z`);
    assert.equal(beijingDay(midnight - 1) + 1, beijingDay(midnight));
    assert.equal(beijingDay(midnight), beijingDay(midnight + 86_399_999));
    assert.notEqual(dailySkyIndex(beijingDay(midnight - 1), 6), dailySkyIndex(beijingDay(midnight), 6));
  }
  assert.equal(beijingDay(Date.parse("2026-11-30T00:00:00+08:00")), beijingDay(Date.parse("2026-11-29T16:00:00Z")));
});

test("every sky is visited once per bag and adjacent days never repeat, including bag boundaries", () => {
  for (const count of [2, 3, 6, 8]) {
    for (let cycle = -5; cycle < 5000; cycle++) {
      const bag = Array.from({ length: count }, (_, offset) => dailySkyIndex(cycle * count + offset, count));
      assert.equal(new Set(bag).size, count);
      assert.ok(bag.every(index => index >= 0 && index < count));
      assert.notEqual(bag[count - 1], dailySkyIndex((cycle + 1) * count, count));
    }
  }
});

test("the same date resolves identically across sessions, with changing order between rounds", () => {
  const day = beijingDay(Date.parse("2026-11-30T04:00:00Z"));
  const sequence = Array.from({ length: 60 }, (_, offset) => dailySkyIndex(day + offset, 6));
  assert.deepEqual(sequence, Array.from({ length: 60 }, (_, offset) => dailySkyIndex(day + offset, 6)));
  assert.notDeepEqual(sequence.slice(0, 6), sequence.slice(6, 12));
  assert.equal(dailySkyIndex(day, 1), 0);
});
