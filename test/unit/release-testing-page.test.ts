import assert from "node:assert/strict";
import { Script } from "node:vm";
import { describe, it } from "node:test";
import { renderReleaseTestingPage, renderReleaseTestingSettingsPage } from "../../src/release-testing/page.js";

const board = {
  stages: [],
  projects: [],
  candidates: [],
  evidence: [],
  attachments: [],
  targets: [],
  metrics: { activeCandidates: 0, blockedCandidates: 0, awaitingReview: 0, readyToLaunch: 0 },
};

describe("release testing page boundaries", () => {
  it("keeps overview and settings renderers independently loadable", () => {
    const pages = [renderReleaseTestingPage(board, "test-nonce"), renderReleaseTestingSettingsPage(board, "test-nonce")];

    for (const page of pages) {
      const scripts = [...page.matchAll(/<script nonce="test-nonce">([\s\S]*?)<\/script>/g)];
      assert.ok(scripts.length > 0);
      for (const script of scripts) assert.doesNotThrow(() => new Script(script[1] ?? ""));
    }
  });

  it("renders task cards with platform lanes and stable drag reorder hooks", () => {
    const page = renderReleaseTestingPage(board, "test-nonce");

    assert.doesNotMatch(page, /preserveScroll|window\.scrollTo|scrollIntoView/);
    assert.match(page, /id="theme-current-name"/);
    assert.match(page, /class="theme-option-icon"/);
    assert.match(page, /relayhub\.sidebar\.restore/);
    assert.match(page, /sidebar-restore-expanded/);
    assert.doesNotMatch(page, /thread-table-head|任务 \/ 版本/);
    assert.doesNotMatch(page, /全部项目集/);
    assert.match(page, /task-card-grid/);
    assert.match(page, /data-platform-advance/);
    assert.match(page, /data-task-id/);
    assert.match(page, /data-project-id/);
    assert.match(page, /const projectChoices/);
    assert.doesNotMatch(page, /kind: ['"]software['"]/);
    assert.match(page, /data-project-drag/);
    assert.match(page, /management\/projects\/order/);
    assert.match(page, /management\/tasks\/order/);
    assert.match(page, /测试主责/);
    assert.match(page, /测试支撑（可多人）/);
    assert.match(page, /candidate-priority/);
    assert.match(page, /candidate-attachment/);
    assert.match(page, /plannedSubmitDate/);
    assert.match(page, /#modal \.modal \{ width: min\(900px/);
    assert.match(page, /scrollbar-gutter: stable/);
    assert.match(page, /overflow: hidden; background: rgba\(16, 29, 34, \.45\)/);
    assert.match(page, /href="\/management#projects"/);
    assert.match(page, /href="\/management#execution"/);
    assert.match(page, /href="\/management#evidence"/);
    assert.match(page, /href="\/weekly-reports"[^>]*>\s*<span class="nav-icon round"><\/span>智能周报/);
    assert.doesNotMatch(page, /\/management\?view=(software|execution|evidence)/);
    assert.doesNotMatch(page, /platform-group|platform-toggle/);
    assert.doesNotMatch(page, /sidebar-toggle[^>]*>[›‹]/);
  });
});
