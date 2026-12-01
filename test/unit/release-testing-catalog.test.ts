import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { PLATFORM_ORDER, PROJECT_GROUP_ALIASES, canonicalProjectGroup, platformLabel } from "../../src/release-testing/catalog.js";

describe("release testing catalog", () => {
  it("keeps platform options in one catalog while leaving projects configurable", () => {
    assert.deepEqual(PROJECT_GROUP_ALIASES, {});
    assert.deepEqual(PLATFORM_ORDER, ["ios", "ipados", "android", "android-tablet", "macos", "windows", "harmonyos", "q7", "q8", "q9", "p1", "server", "ai"]);
  });

  it("keeps configured project names unchanged", () => {
    assert.equal(canonicalProjectGroup("  My project  "), "My project");
    assert.equal(canonicalProjectGroup("Other project"), "Other project");
  });

  it("provides a stable label for every supported platform", () => {
    assert.equal(platformLabel("android"), "Android");
    assert.equal(platformLabel("harmonyos"), "HarmonyOS");
    for (const platform of ["q7", "q8", "q9", "p1"]) assert.equal(platformLabel(platform), platform.toUpperCase());
    assert.equal(platformLabel("server"), "Server");
    assert.equal(platformLabel("ai"), "AI");
    assert.equal(platformLabel("unknown"), "unknown");
  });
});
