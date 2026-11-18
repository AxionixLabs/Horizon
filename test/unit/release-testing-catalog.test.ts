import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { PLATFORM_ORDER, PROJECT_GROUP_ALIASES, TEST_PROJECT_GROUPS, canonicalProjectGroup, platformLabel } from "../../src/release-testing/catalog.js";

describe("release testing catalog", () => {
  it("keeps the supported project groups and platform order in one catalog", () => {
    assert.deepEqual(TEST_PROJECT_GROUPS, [
      "Neewer Home", "Neewer Studio", "Neewer Flash", "Neewer Mic",
      "Neewer Teleprompter", "Neewer Control Center (NCC)", "Neewer Studio Tablet",
    ]);
    assert.deepEqual(PLATFORM_ORDER, ["ios", "ipados", "android", "android-tablet", "macos", "windows", "harmonyos"]);
  });

  it("normalizes legacy project aliases without changing unknown names", () => {
    for (const [alias, canonical] of Object.entries(PROJECT_GROUP_ALIASES)) assert.equal(canonicalProjectGroup(alias), canonical);
    assert.equal(canonicalProjectGroup("  Neewer Home  "), "Neewer Home");
    assert.equal(canonicalProjectGroup("Other project"), "Other project");
  });

  it("provides a stable label for every supported platform", () => {
    assert.equal(platformLabel("android"), "Android");
    assert.equal(platformLabel("harmonyos"), "HarmonyOS");
    assert.equal(platformLabel("unknown"), "unknown");
  });
});
