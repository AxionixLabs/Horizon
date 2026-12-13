import assert from "node:assert/strict";
import test from "node:test";
import { calculateCareDue } from "../../src/plants/care-calendar.js";

test("跨月、闰年、跨年和夏令时按日计算", () => {
  assert.deepEqual(calculateCareDue("2028-02-29", "2028-02-28", 2), { dueDate: "2028-03-01", daysRemaining: 1, status: "upcoming" });
  assert.deepEqual(calculateCareDue("2027-01-01", "2026-12-30", 2), { dueDate: "2027-01-01", daysRemaining: 0, status: "today" });
  assert.deepEqual(calculateCareDue("2026-03-10", "2026-03-07", 2), { dueDate: "2026-03-09", daysRemaining: -1, status: "overdue" });
});
test("缺少基准或周期不编造提醒", () => {
  assert.equal(calculateCareDue("2026-12-14", null, 7), null);
  assert.equal(calculateCareDue("2026-12-14", "2026-12-01", null), null);
});
test("拒绝非法日期、未来基准与非法周期", () => {
  for (const date of ["2026-02-29", "2026-04-31", "2026-2-1", "0000-01-01", "2026-13-01"]) assert.throws(() => calculateCareDue(date, null, 7), RangeError);
  assert.throws(() => calculateCareDue("2026-12-14", "2026-12-15", 7), RangeError);
  for (const interval of [0, -1, 1.5, Infinity, NaN, 3661]) assert.throws(() => calculateCareDue("2026-12-14", "2026-12-01", interval), RangeError);
});
