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
    const pages = [renderReleaseTestingPage(board, "test-nonce"), renderReleaseTestingSettingsPage(board, "test-nonce")];

    for (const page of pages) {
      assert.match(page, /<script nonce="test-nonce">/);
      const scriptStart = page.indexOf("<script>");
      const nonceScriptStart = page.indexOf('<script nonce="test-nonce">');
      const actualScriptStart = nonceScriptStart >= 0 ? nonceScriptStart : scriptStart;
      const scriptEnd = page.lastIndexOf("</script>");
      assert.ok(actualScriptStart >= 0);
      assert.ok(scriptEnd > actualScriptStart);
      assert.doesNotThrow(() => new Script(page.slice(actualScriptStart + '<script nonce="test-nonce">'.length, scriptEnd)));
    }
  });

  it("collapses a platform in place without restoring page scroll", () => {
    const page = renderReleaseTestingPage(board, "test-nonce");

    assert.match(page, /group\?\.classList\.toggle\('is-open', isOpen\)/);
    assert.doesNotMatch(page, /preserveScroll|window\.scrollTo|scrollIntoView/);
    assert.match(page, /id="theme-current-name"/);
    assert.match(page, /class="theme-option-icon"/);
    assert.match(page, /relayhub\.sidebar\.restore/);
    assert.doesNotMatch(page, /sidebar-toggle[^>]*>[›‹]/);
  });
});
