import assert from "node:assert/strict";
import test from "node:test";
import { renderTestReportDocument } from "../../src/test-reports/document.js";
import { releaseReport } from "../helpers/report-ui-fixture.js";
import { groupReportCompatibility } from "../../src/test-reports/compatibility.js";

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

test("compatibility grouping follows configured platforms, keeps empty platforms and never guesses from device names", () => {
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
  assert.deepEqual(groups.map(group => group.platform), ["android-tablet", "ios", "windows"]);
  assert.deepEqual(groups.map(group => group.devices.length), [1, 1, 0]);
  assert.equal(groups[1]!.devices[0]!.model, "Android 名称的测试设备");
  assert.equal(groups[1]!.targets.length, 2);
  const document = renderTestReportDocument({ ...releaseReport, model });
  assert.match(document, /该平台尚未配置兼容机型/);
  assert.doesNotMatch(document, /未选平台设备|已停用机型/);
});
