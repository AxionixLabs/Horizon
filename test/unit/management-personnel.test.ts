import assert from "node:assert/strict";
import { it } from "node:test";
import { ApiError } from "../../frontend/shared/api.js";
import { contactCandidates, contactDescription } from "../../frontend/features/settings/personnel-model.js";

it("validates ambiguous contact response fields and deduplicates exact user IDs", () => {
  const result = contactCandidates(new ApiError("请选择联系人", 409, { candidates: [
    null, "not an object", {}, { userId: "" }, { userId: "bad\nid" }, { userId: "a".repeat(161) },
    { userId: " a ", name: " 林泽 ", department: "质量中心", position: { invalid: true }, jobNumber: "A001" },
    { userId: "a", name: "duplicate" }, { userId: "b", name: "<img src=x>", position: "研发工程师" },
  ] }));
  assert.deepEqual(result.map(item => item.userId), ["a", "b"]);
  assert.equal(result[0]!.name, "林泽");
  assert.equal(result[0]!.position, undefined);
  assert.equal(result[1]!.name, "<img src=x>", "display text is preserved for React escaping");
  assert.equal(contactDescription(result[0]!), "部门：质量中心 · 工号：A001 · userId：a");
  assert.deepEqual(contactCandidates(new ApiError("unavailable", 503, { candidates: result })), []);
  assert.deepEqual(contactCandidates({ status: 409, candidates: result }), []);
  assert.deepEqual(contactCandidates(new ApiError("invalid", 409, { candidates: {} })), []);
});
