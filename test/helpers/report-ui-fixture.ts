import type { QaHistory } from "../../src/reporting/page.js";
import { compareSnapshots, createSnapshot, initialBaseline, snapshotIndex } from "../../src/reporting/snapshot.js";
import type { QaReportConfig } from "../../src/reporting/config.js";
import type { TestReport } from "../../src/test-reports/types.js";
import type { WeeklyReportPreview } from "../../src/weekly-report/types.js";

export const weeklyConnectionId = "11111111-1111-4111-8111-111111111111";
export const weeklyPreview: WeeklyReportPreview = {
  runId: "22222222-2222-4222-8222-222222222222", connectionId: weeklyConnectionId, name: "测试人员", group: "APP组", position: "App测试",
  current: { start: "2026-11-16", end: "2026-11-20", workdays: [] }, previous: { start: "2026-11-09", end: "2026-11-13", workdays: [] },
  thisWeek: ["完成客户端回归与问题复核"], unfinished: [], longTerm: ["维护兼容机型清单"], nextWeek: "继续验证新版本", planDueDate: "2026-11-27",
  items: [{ content: "完成客户端回归与问题复核", progress: "100%", nextWeek: "继续验证新版本", planDueDate: "2026-11-27", longTerm: false }, { content: "维护兼容机型清单", progress: "进行中", nextWeek: "", planDueDate: "", longTerm: true }], targetTable: { baseId: "base", tableId: "table", name: "智能信息化部周报汇总" }, generatedAt: "2026-11-20T08:00:00.000Z",
};
export function qaView(profile: "app" | "web" = "app"): QaHistory {
  const config: QaReportConfig = { profile, baseUrl: "https://zentao.example.test/", token: "fixture", products: ["18"], enabled: false };
  const product = { id: 18, name: profile === "app" ? "Neewer Home" : "项目管理系统" };
  const bug = { id: 1001, product: 18, title: "登录页在弱网下未显示重试入口", status: "active" as const, resolution: "", priority: 1, severity: 2, owner: "研发人员", openedAt: Date.parse("2026-11-10T01:00:00Z") };
  const before = createSnapshot([{ product, bugs: [bug, { ...bug, id: 1002, title: "设备列表刷新后丢失筛选" }, { ...bug, id: 1003, title: "迁移后的缺陷需核实" }] }], config, new Date("2026-11-19T09:30:00Z"));
  const baseline = initialBaseline(before);
  const snapshot = createSnapshot([{ product, bugs: [bug, { ...bug, id: 1002, status: "closed", title: "设备列表刷新后丢失筛选" }, { ...bug, id: 1004, status: "resolved", resolution: "postponed", priority: 2, title: "低优先级文案延后处理" }] }], config, new Date("2026-11-20T09:30:00Z"), baseline, before);
  snapshot.queuedAt = "2026-11-20T09:30:01Z";
  return { profile, scope: snapshot.scope, snapshot, baseline, comparison: compareSnapshots(snapshot, before, config.baseUrl), comparisonDate: before.date, history: [snapshotIndex(snapshot), snapshotIndex(before)], baseUrl: config.baseUrl };
}
export const releaseReport: TestReport = {
  id: "report-fixture-home", candidateId: "task-fixture", projectId: "home", projectName: "Neewer Home", ruleSetId: "home-rule", templateId: "release-v1", generatedAt: "2026-11-20T08:00:00Z", sourceFingerprint: "b".repeat(64), fingerprint: "a".repeat(64), status: "ready",
  model: { document: { projectName: "Neewer Home", taskTitle: "Home 客户端回归", reportTitle: "NEEWER Home 测试报告", testType: "版本回归", clientVersions: ["Android V2.1.8", "iOS V2.2.4"], owner: "测试主责", testSupports: ["测试支撑"], developers: ["研发人员"], generatedAt: "2026-11-20T08:00:00Z", templateId: "release-v1", ruleSetId: "home-rule", ruleSetVersion: 1 }, conclusion: { status: "pending", unresolvedBugCount: 1, reviewText: "请结合遗留缺陷评估本次发布。", gateReasons: ["风险结论尚待确认"] }, risks: ["弱网下的登录重试问题尚未修复。"], versionContents: [{ title: "登录体验优化", conclusion: "基础流程已验证", source: "requirements" }], regressionScope: [{ module: "用户中心", points: "登录、注册、注销、密码找回" }], bugs: [{ id: 1001, title: "登录页在弱网下未显示重试入口", priority: 1, severity: 2, status: "active", owner: "研发人员", url: "https://zentao.example.test/bug-view-1001.html", openedAt: "2026-11-10T01:00:00Z" }], compatibilityTargets: [{ platform: "ios", deviceType: "手机", model: "iPhone 16", systemVersion: "iOS 26", enabled: true }, { platform: "android", deviceType: "手机", model: "Pixel 9", systemVersion: "Android 16", enabled: true }], platformResults: [{ targetId: "home-ios", platform: "ios", name: "iOS", progress: "install-running", status: "completed" }, { targetId: "home-android", platform: "android", name: "Android", progress: "test-passed", status: "completed" }], dataQualityWarnings: ["机型清单为配置范围，实际验证结果以测试记录为准。"] },
};
