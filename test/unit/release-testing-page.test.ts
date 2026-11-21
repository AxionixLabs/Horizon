import assert from "node:assert/strict";
import { Script } from "node:vm";
import { describe, it } from "node:test";
import { renderReleaseTestingPage } from "../../src/release-testing/page.js";
import { renderReleaseTestingSettingsPage } from "../../src/release-testing/page-settings.js";
import { TASK_TYPES } from "../../src/release-testing/types.js";

const board = {
  stages: [],
  projects: [],
  candidates: [],
  evidence: [],
  attachments: [],
  targets: [],
  metrics: { activeCandidates: 0, blockedCandidates: 0, awaitingReview: 0, readyToLaunch: 0 },
};

const configuredBoard = {
  ...board,
  projects: [{
    id: "project-1",
    name: "Home Studio",
    owner: "测试负责人",
    apps: [],
    targets: ["android-1"],
    logoDataUrl: "data:image/png;base64,AA==",
    status: "active" as const,
    sortOrder: 0,
    createdAt: "2026-11-20T00:00:00.000Z",
    updatedAt: "2026-11-20T00:00:00.000Z",
  }],
  targets: [{
    id: "android-1",
    name: "Home Studio",
    kind: "app" as const,
    platform: "android" as const,
    enabled: true,
  }],
};

describe("release testing page boundaries", () => {
  it("keeps the homepage and settings workbench scripts parseable", () => {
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
    assert.match(page, /\.task-card-progress \{[^}]*display: flex;[^}]*flex-wrap: nowrap;[^}]*min-width: 0;/);
    assert.match(page, /\.task-card-kind \{[^}]*align-items: center;[^}]*justify-content: flex-start;[^}]*text-align: left;/);
    assert.match(page, /\.task-card \.thread-kind \{[^}]*margin: 0;[^}]*line-height: 1;/);
    assert.match(page, /task-card-version\.priority-P0/);
    assert.match(page, /priorityClass/);
    assert.match(page, /aria-label="优先级 P0"/);
    assert.match(page, /任务进度/);
    assert.doesNotMatch(page, /测试进度/);
    assert.match(page, /data-platform-focus/);
    assert.match(page, /event\.target === event\.currentTarget\) void close\(\)/);
    assert.match(page, /data-task-id/);
    assert.match(page, /data-project-id/);
    assert.match(page, /const projectChoices/);
    assert.match(page, /const openCandidate = \(\) => \{ if \(!board\.projects\.length\)/);
    assert.match(page, /需要新建项目。/);
    assert.doesNotMatch(page, /kind: ['"]software['"]/);
    assert.match(page, /data-project-drag/);
    assert.match(page, /title="拖动调整项目集顺序"/);
    assert.match(page, /aria-label="项目集 .*可拖动调整顺序"/);
    assert.match(page, /management\/projects\/order/);
    assert.match(page, /management\/tasks\/order/);
    assert.doesNotMatch(page, /任务页不支持删除项目，请前往设置页操作。/);
    assert.doesNotMatch(page, /class="project-delete"/);
    assert.match(page, /任务总览/);
    assert.match(page, /任务主责/);
    assert.match(page, /任务支撑/);
    assert.match(page, /任务类型/);
    assert.match(page, /candidate-task-type/);
    for (const taskType of TASK_TYPES) assert.match(page, new RegExp(taskType));
    assert.match(page, /candidate-priority/);
    assert.doesNotMatch(page, /candidate-attachment/);
    assert.doesNotMatch(page, /<select\b/);
    assert.match(page, /setupCustomSelect/);
    assert.match(page, /custom-select-menu/);
    assert.match(page, /plannedSubmitDate/);
    assert.doesNotMatch(page, /candidate-version|candidate-devices/);
    assert.match(page, /#modal \.modal \{ width: min\(900px/);
    assert.match(page, /scrollbar-gutter: stable/);
    assert.match(page, /overflow: hidden; background: rgba\(16, 29, 34, \.45\)/);
    assert.doesNotMatch(page, /data-anchor="projects"/);
    assert.match(page, /href="\/management#execution"/);
    assert.match(page, /href="\/management#evidence"/);
    assert.match(page, /证据日志/);
    assert.doesNotMatch(page, /证据与日志/);
    assert.doesNotMatch(page, /evidence-entry|add-evidence|登记证据/);
    assert.match(page, /href="\/weekly-reports"[^>]*>\s*<span class="nav-icon round"><\/span>智能周报/);
    assert.match(page, /class="sidebar-settings"[^>]*data-anchor="settings"/);
    assert.match(page, /class="sidebar-settings-gear"/);
    assert.doesNotMatch(page, /id="settings-trigger"/);
    assert.doesNotMatch(page, /\/management\?view=(software|execution|evidence)/);
    assert.doesNotMatch(page, /platform-group|platform-toggle/);
    assert.doesNotMatch(page, /sidebar-toggle[^>]*>[›‹]/);
  });

  it("renders settings targets with independent add and reorder controls", () => {
    const page = renderReleaseTestingSettingsPage(board, "test-nonce");

    assert.match(page, /class="shell sidebar-collapsed"/);
    assert.match(page, /sidebar-restore-expanded/);
    assert.doesNotMatch(page, /sidebar-restore-collapsed/);
    assert.match(page, /data-group-drag/);
    assert.match(page, /data-target-drag/);
    assert.match(page, /id="target-add-project"/);
    assert.match(page, /id="target-add-logo"/);
    assert.match(page, /id="target-logo-editor-modal"/);
    assert.doesNotMatch(page.slice(page.indexOf('<form class="target-add-form"'), page.indexOf('</form>', page.indexOf('<form class="target-add-form"'))), /target-add-logo-editor/);
    assert.match(page, /accept="image\/png,image\/jpeg,image\/webp"/);
    assert.match(page, /logoDataUrl/);
    assert.match(page, /id="target-add-logo-crop"/);
    assert.match(page, /data-corner="nw"/);
    assert.match(page, /data-corner="se"/);
    assert.match(page, /id="target-add-logo-restore"/);
    assert.match(page, /restoreTargetLogo/);
    assert.match(page, /syncTargetLogoActionButtons/);
    assert.match(page, /draftMatchesOriginal/);
    assert.match(page, /clearTargetLogo/);
    assert.match(page, /target-logo-editor-modal.*target-add-logo-clear, #target-add-logo-restore/);
    assert.match(page, /data-group-logo/);
    assert.match(page, /target-group-head[\s\S]*target-group-logo-button[\s\S]*target-group-project-name/);
    assert.doesNotMatch(page, /target-group-logo-stage/);
    assert.match(page, /恢复默认图标/);
    assert.match(page, /targetAddLogoDefaultDataUrl=projectLogos\.generic/);
    assert.match(page, /target-add-form/);
    assert.match(page, /id="target-add-placeholder"/);
    assert.match(page, /新增项目平台/);
    assert.match(page, /Server/);
    assert.match(page, /AI/);
    assert.doesNotMatch(page, /<section class="panel platform-panel"/);
    assert.match(page, /data-group-add/);
    assert.match(page, /测试人员与开发人员/);
    assert.match(page, /personnel-form/);
    assert.match(page, /查询并新增/);
    assert.match(page, /management\/personnel/);
    assert.match(page, /userid 已匹配/);
    assert.doesNotMatch(page, /对象名称|对象类型|data-add-target|target-group-add-panel/);
    assert.match(page, /平台顺序已保存/);
    assert.match(page, /项目集顺序已保存/);
    assert.match(page, /拖动项目集调整项目顺序/);
    assert.match(page, /\.shell \{[^}]*transition:none;/);
    assert.match(page, /grid-template-columns:minmax\(0,1fr\) minmax\(300px,360px\)/);
    assert.match(page, /@media \(max-width:1120px\) and \(min-width:851px\)/);
    assert.doesNotMatch(page, /<div class="top">/);
    assert.doesNotMatch(page, /返回测试总览/);
  });

  it("hosts settings inside the homepage workspace shell", () => {
    const page = renderReleaseTestingPage(board, "test-nonce");
    assert.match(page, /id="settings-workspace"/);
    assert.match(page, /href="\/management#settings"/);
    assert.match(page, /data-anchor="settings"/);
    assert.match(page, /settings-open main > \.hero-grid/);
    assert.match(page, /relayhub:settings-saved/);
    assert.match(page, /data-project-rename/);
    assert.match(page, /data-project-delete/);
    assert.match(page, /beginProjectRename/);
    assert.match(page, /target-group-project-input/);
    assert.doesNotMatch(page, /project-rename-form/);
    const configuredPage = renderReleaseTestingPage(configuredBoard, "test-nonce");
    assert.match(configuredPage, /target-group-project-name/);
    assert.match(configuredPage, /data-project-rename/);
    assert.doesNotMatch(configuredPage, /project-rename-form/);
    assert.doesNotMatch(page, /id="settings-shell"/);
    const scripts = [...page.matchAll(/<script nonce="test-nonce">([\s\S]*?)<\/script>/g)];
    assert.ok(scripts.length >= 2);
    for (const script of scripts) assert.doesNotThrow(() => new Script(script[1] ?? ""));
  });
});

\r\n