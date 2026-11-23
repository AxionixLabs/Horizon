import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { QA_APP_PROJECT_ORDER, qaProjectDisplayName, qaProjectRank } from "../../src/reporting/qa-project-order.js";

describe("QA App project display order", () => {
  it("canonicalizes App product labels without exposing the NCC short name", () => {
    assert.equal(qaProjectDisplayName("app", "NEEWER Home"), "Neewer Home");
    assert.equal(qaProjectDisplayName("app", "Studio"), "Neewer Studio");
    assert.equal(qaProjectDisplayName("app", "NCC"), "Neewer Control Center");
    assert.equal(qaProjectDisplayName("app", "NEEWER Control Center"), "Neewer Control Center");
    assert.equal(qaProjectDisplayName("app", "NEEWER Control Center（NCC）"), "Neewer Control Center");
    assert.equal(qaProjectDisplayName("web", "NCC"), "NCC");
  });

  it("ranks the seven App products in the requested order and keeps unknowns last", () => {
    const source = ["Studio Tablet", "NCC", "Mic", "Flash", "Home", "Teleprompter", "Studio", "Other"];
    const sorted = source.map((name, index) => ({ name, index }))
      .sort((a, b) => qaProjectRank("app", a.name) - qaProjectRank("app", b.name) || a.index - b.index)
      .map(item => qaProjectDisplayName("app", item.name));
    assert.deepEqual(sorted, [...QA_APP_PROJECT_ORDER, "Neewer Other"]);
  });
});
