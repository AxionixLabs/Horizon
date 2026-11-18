import assert from "node:assert/strict";
import { Script } from "node:vm";
import { describe, it } from "node:test";
import { renderReleaseTestingPage, renderReleaseTestingSettingsPage } from "../../src/release-testing/page.js";

const board = {
  stages: [],
  projects: [],
  candidates: [],
  evidence: [],
  targets: [],
  metrics: { activeCandidates: 0, blockedCandidates: 0, awaitingReview: 0, readyToLaunch: 0 },
};

describe("release testing page boundaries", () => {
  it("keeps overview and settings renderers independently loadable", () => {
    const pages = [renderReleaseTestingPage(board), renderReleaseTestingSettingsPage(board)];

    for (const page of pages) {
      const scriptStart = page.indexOf("<script>");
      const scriptEnd = page.lastIndexOf("</script>");
      assert.ok(scriptStart >= 0);
      assert.ok(scriptEnd > scriptStart);
      assert.doesNotThrow(() => new Script(page.slice(scriptStart + "<script>".length, scriptEnd)));
    }
  });
});
