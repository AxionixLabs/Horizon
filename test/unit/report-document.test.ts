import assert from "node:assert/strict";
import test from "node:test";
import { renderTestReportDocument, renderReportMain } from "../../src/test-reports/document.js";
import { releaseReport } from "../helpers/report-ui-fixture.js";
import { groupReportCompatibility } from "../../src/test-reports/compatibility.js";
import { renderTestReportPage, renderTestReportMarkdown } from "../../src/test-reports/page.js";
import { PROJECT_LOGO_CONFIG } from "../../src/release-testing/project-logos.js";

test("optional chapters keep body headings, directory numbering and reading count aligned", () => {
  for (const scope of [false, true]) for (const compatibility of [false, true]) {
    const report = structuredClone(releaseReport);
    report.model.regressionScopeText = scope ? "登录与设备连接" : "";
    report.model.compatibilitySystems = compatibility
      ? [{ targetId: "home-ios", platform: "ios", systemId: "ios", versionId: "ios-26", system: "iOS", version: "26" }] : [];
    const main = renderReportMain(report, { standalone: true });
    const expected = ["conclusion", "risk", "version", ...(scope ? ["scope"] : []), "bugs", ...(compatibility ? ["compatibility"] : []), "fingerprint"];
    assert.deepEqual([...main.matchAll(/data-report-section="([^"]+)"/g)].map(match => match[1]), expected);
    const nav = main.match(/<nav class="rd-toc"[^>]*>(.*?)<\/nav>/s)![1]!;
    assert.deepEqual([...nav.matchAll(/data-report-nav="([^"]+)"/g)].map(match => match[1]), expected);
    const numbers = [...main.matchAll(/class="rd-chapter-heading"><h2><span>([^<]+)<\/span>/g)].map(match => match[1]);
    assert.deepEqual(numbers, ["一、", "二、", "三、", "四、", "五、", "六、"].slice(0, expected.length - 1));
    assert.deepEqual([...nav.matchAll(/<span>([^<]+)<\/span>/g)].map(match => match[1]), numbers);
    assert.ok(main.includes(`data-report-chapter-count>1 / ${expected.length}<`));
    assert.doesNotMatch(main, /class="rd-toolbar"|<dialog|class="rd-live"/);
  }
});

test("the shared report document escapes source text and rejects executable BUG links", () => {
  const report = structuredClone(releaseReport);
  report.model.document.reportTitle = '<img src=x onerror="alert(1)">';
  report.model.risks = ['</p><script>alert("risk")</script>'];
  report.model.bugs[0]!.url = "javascript:alert(1)";
  report.model.bugs[0]!.owner = '\"><img src=x onerror="alert(2)">';
  report.model.bugs[0]!.title = '<script>alert("bug")</script>';
  const page = renderTestReportDocument(report);
  assert.match(page, /&lt;img src=x onerror=&quot;alert\(1\)&quot;&gt;/);
  assert.match(page, /&lt;script&gt;/);
  assert.doesNotMatch(page, /<script>|<img src=x|href="javascript:/);
  assert.match(page, /data-bug-url=""/);
  assert.match(page, /data-bug-owner="&quot;&gt;&lt;img/);
  assert.match(page, /data-report-theme="dark"/);
});

test("the priority chart uses frozen BUG counts and keeps unclassified values separate", () => {
  const report = structuredClone(releaseReport);
  const bug = report.model.bugs[0]!;
  report.model.bugs = [{ ...bug, priority: 1 }, { ...bug, priority: 1 }, { ...bug, priority: 4 }, { ...bug, priority: 0 }];
  const document = renderTestReportDocument(report);
  assert.match(document, /P1<\/span><strong>2<\/strong>/);
  assert.match(document, /P4<\/span><strong>1<\/strong>/);
  assert.match(document, /未分级<\/span><strong>1<\/strong>/);
  assert.doesNotMatch(document, />P0<\/span>/);
});

test("the report cover and signing confirmation use the configured project logo with a safe fallback", () => {
  const logo = "data:image/png;base64,cHJvamVjdA==";
  const html = renderTestReportDocument(releaseReport, { standalone: true, projectLogoDataUrl: logo });
  assert.ok(renderTestReportPage(releaseReport, { projectLogoDataUrl: logo }).includes(`<link rel="icon" href="${logo}">`));
  assert.ok(html.includes(`<img class="rd-project-logo" src="${logo}"`));
  assert.ok(html.includes(`<img class="rd-sign-project-logo" src="${logo}"`));
  for (const source of [undefined, 'data:image/svg+xml;base64,PHN2Zy8+', 'x" onerror="alert(1)']) {
    const fallback = renderTestReportDocument(releaseReport, { ...(source ? { projectLogoDataUrl: source } : {}) });
    assert.ok(fallback.includes(`<img class="rd-project-logo" src="${PROJECT_LOGO_CONFIG.generic}"`));
    assert.doesNotMatch(fallback, /onerror=|data:image\/svg/);
    assert.ok(renderTestReportPage(releaseReport, { projectLogoDataUrl: source }).includes(`<link rel="icon" href="${PROJECT_LOGO_CONFIG.generic}">`));
  }
});

test("cover and signature branding keep every frozen platform, including missing versions, without mixing Android and tablets", () => {
  const report = structuredClone(releaseReport);
  const result = { progress: "install-running", status: "completed" } as const;
  report.model.platformResults = [
    { ...result, targetId: "tablet", platform: "android-tablet", name: "平板" },
    { ...result, targetId: "phone", platform: "android", name: "手机" },
    { ...result, targetId: "phone-beta", platform: "android", name: "内部分发" },
    { ...result, targetId: "ios", platform: "ios", name: "iOS" },
  ];
  report.model.document.clientVersions = ["Android Tablet V3.0", "Android V2.0", "Android V2.1"];
  const document = renderTestReportDocument(report, { standalone: true, projectLogoDataUrl: "javascript:alert(1)" });
  assert.match(document, /data-sign-platform="android-tablet"[^>]*><span><small>Android Tablet<\/small><strong>V3.0<\/strong>/);
  assert.match(document, /data-sign-platform="android"[^>]*><span><small>Android<\/small><strong>V2.0 \/ V2.1<\/strong>/);
  assert.match(document, /data-sign-platform="ios"[^>]*><span><small>iOS<\/small><strong>未提供版本<\/strong>/);
  assert.equal(document.match(/data-sign-platform="android"/g)?.length, 1);
  assert.doesNotMatch(document, /src="javascript:/);
  const cover = document.slice(document.indexOf('<div class="rd-versions"'), document.indexOf('<a class="rd-start-reading"'));
  assert.deepEqual([...cover.matchAll(/data-report-version-platform="([^"]+)"/g)].map(match => match[1]), ["android-tablet", "android", "ios"]);
  assert.match(cover, /data-report-platform-logo="android-tablet"[^>]*><\/span><span>Android Tablet<\/span><strong>V3.0<\/strong>/);
  assert.match(cover, /data-report-platform-logo="android"[^>]*><\/span><span>Android<\/span><strong>V2.0 \/ V2.1<\/strong>/);
  assert.match(cover, /data-report-platform-logo="ios"[^>]*><\/span><span>iOS<\/span><strong class="rd-version-empty">版本未提供<\/strong>/);
  report.model.document.clientVersions = [];
  const empty = renderTestReportDocument(report);
  assert.equal(empty.match(/class="rd-version-empty">版本未提供/g)?.length, 3);
  assert.equal(empty.match(/data-report-version-platform=/g)?.length, 3);
});

test("compatibility grouping follows configured platforms, hides empty platforms and never guesses from device names", () => {
  const model = structuredClone(releaseReport.model);
  model.platformResults = [
    { targetId: "tablet", platform: "android-tablet", name: "平板", progress: "install-running", status: "completed" },
    { targetId: "ios", platform: "ios", name: "iOS", progress: "install-running", status: "in-progress" },
    { targetId: "ios-second", platform: "ios", name: "iOS 内部分发", progress: "install-running", status: "completed" },
    { targetId: "windows", platform: "windows", name: "桌面", progress: "test-ready", status: "in-progress" },
  ];
  model.compatibilityTargets = [
    { platform: "ios", deviceType: "设备", model: "Android 名称的测试设备", systemVersion: "系统 1", enabled: true },
    { platform: "android-tablet", deviceType: "设备", model: "Tablet", systemVersion: "系统 2", enabled: true },
    { platform: "android", deviceType: "设备", model: "未选平台设备", systemVersion: "系统 3", enabled: true },
    { platform: "ios", deviceType: "设备", model: "已停用机型", systemVersion: "系统 4", enabled: false },
  ];
  const groups = groupReportCompatibility(model);
  assert.deepEqual(groups.map(group => group.platform), ["android-tablet", "ios"]);
  assert.deepEqual(groups.map(group => group.devices.length), [1, 1]);
  assert.equal(groups[1]!.devices[0]!.model, "Android 名称的测试设备");
  assert.equal(groups[1]!.targets.length, 2);
  const document = renderTestReportDocument({ ...releaseReport, model });
  assert.doesNotMatch(document, /该平台尚未配置兼容机型|data-report-platform="windows"|未选平台设备|已停用机型/);
});

test("report compatibility omits empty system groups and removes the chapter and navigation when none are selected", () => {
  const report = structuredClone(releaseReport), model = report.model;
  model.platformResults.push({ targetId: "server", platform: "server", name: "Server", progress: "install-running", status: "completed" });
  model.compatibilitySystems = [{ targetId: "home-ios", platform: "ios", systemId: "ios", versionId: "ios-26", system: "iOS", version: "26" }];
  assert.deepEqual(groupReportCompatibility(model).map(group => group.platform), ["ios"]);
  let html = renderTestReportDocument(report), markdown = renderTestReportMarkdown(report);
  assert.match(html, /data-report-platform="ios"/);
  assert.match(html, /data-report-platform-logo="ios"/);
  assert.match(html, /data-report-system-logo="ios" data-report-system-version="26"/);
  assert.doesNotMatch(html, /data-report-platform="(?:android|server)"|0 个系统版本/);
  assert.doesNotMatch(markdown, /### (?:Android|Server)/);
  model.compatibilitySystems = [];
  html = renderTestReportDocument(report); markdown = renderTestReportMarkdown(report);
  assert.doesNotMatch(html, /report-compatibility|兼容性测试|兼容性与适配|<span>兼容系统<\/span>|<span>兼容平台<\/span>/);
  assert.match(html, /data-report-chapter-count>1 \/ 6</);
  assert.doesNotMatch(markdown, /兼容性与适配|### (?:iOS|Android|Server)/);
  assert.match(html, /数据范围与限制/);
  assert.match(markdown, /数据范围与校验说明/);
});
