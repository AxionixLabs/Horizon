import assert from "node:assert/strict";
import test from "node:test";
import { FOREST_VIEW, PLANTING_SITES } from "../../frontend/features/plants/forest/composition.js";

test("林间种植位置稳定、唯一且完整处于画面内", () => {
  assert.equal(new Set(PLANTING_SITES.map(site => site.id)).size, PLANTING_SITES.length);
  for (const site of PLANTING_SITES) {
    assert.ok(site.x - site.rx >= 0 && site.x + site.rx <= FOREST_VIEW.width);
    assert.ok(site.y - site.ry >= 0 && site.y + site.ry <= FOREST_VIEW.height);
    assert.ok(site.rx > 0 && site.ry > 0);
    assert.ok(site.x + site.rx <= 550 || site.x - site.rx >= 680, "中央透光通道保持通畅");
  }
});
test("种植位置地面范围互不重叠", () => {
  for (let i = 0; i < PLANTING_SITES.length; i++) {
    const a = PLANTING_SITES[i]!;
    for (const b of PLANTING_SITES.slice(i + 1)) {
      assert.ok(Math.abs(a.x - b.x) >= a.rx + b.rx || Math.abs(a.y - b.y) >= a.ry + b.ry);
    }
  }
});
