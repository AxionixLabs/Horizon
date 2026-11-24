import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { matchesPersonQuery } from "../../frontend/shared/person-search.js";

describe("person search", () => {
  it("matches Chinese names by full pinyin and initials", () => {
    assert.equal(matchesPersonQuery("linze", "林泽"), true);
    assert.equal(matchesPersonQuery("lin z", "林泽"), true);
    assert.equal(matchesPersonQuery("lz", "林泽"), true);
    assert.equal(matchesPersonQuery("linyue", "林悦"), true);
    assert.equal(matchesPersonQuery("lz", "林悦"), false);
  });

  it("keeps direct text and metadata matching", () => {
    assert.equal(matchesPersonQuery("质量", "林泽", "质量中心"), true);
    assert.equal(matchesPersonQuery("a001", "林泽", "A001"), true);
    assert.equal(matchesPersonQuery("", "任意姓名"), true);
  });
});
