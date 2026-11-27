import type { QaHistory } from "../../src/reporting/history.js";
import { compareSnapshots, createSnapshot, initialBaseline, snapshotIndex } from "../../src/reporting/snapshot.js";
import type { QaReportConfig } from "../../src/reporting/config.js";
import type { TestReport } from "../../src/test-reports/types.js";
import type { WeeklyReportPreview } from "../../src/weekly-report/types.js";
import { InMemoryQaReportRepository } from "../../src/reporting/repository.js";
import { readRecentQaReport } from "../../src/reporting/recent.js";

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
export async function qaRecentView(profile: "app" | "web" = "app", date?: string) {
  const source = qaView(profile), repository = new InMemoryQaReportRepository();
  const config: QaReportConfig = { profile, baseUrl: source.baseUrl, token: "fixture", products: ["18", "19", "22", "20"], enabled: false };
  const data = structuredClone(source.snapshot!.data), bug = data[0]!.bugs[0]!;
  data.push({ product: { id: 19, name: profile === "app" ? "Neewer Studio" : "ERPQ7" }, bugs: [{ ...bug, product: 19, id: 2001, status: "resolved", resolution: "fixed", title: "参数保存后需要重新校验" }] },
    { product: { id: 22, name: profile === "app" ? "Neewer Mic" : "工厂ERPQ9" }, bugs: [{ ...bug, product: 22, id: 3001, title: "麦克风连接中断后未自动恢复" }] },
    { product: { id: 20, name: profile === "app" ? "Neewer Studio Tablet" : "SZQ8WMS" }, bugs: [] });
  const beforeData = structuredClone(data);
  beforeData[0]!.bugs = source.baseline!.bugs.map(item => ({ ...bug, ...item }));
  const before = createSnapshot(beforeData, config, new Date("2026-11-19T09:30:00Z"));
  const current = createSnapshot(data, config, new Date("2026-11-20T09:30:00Z"), initialBaseline(before), before);
  current.queuedAt = "2026-11-20T09:30:01Z";
  for (const snapshot of [createSnapshot(data, config, new Date("2026-11-16T09:30:00Z")), before, current]) await repository.insert(snapshot);
  return (await readRecentQaReport(repository, { profile, scope: current.scope, baseUrl: source.baseUrl, date }, new Date("2026-11-23T02:00:00Z")))!;
}
export const releaseReport: TestReport = {
  id: "report-fixture-home", candidateId: "task-fixture", projectId: "home", projectName: "Neewer Home", ruleSetId: "home-rule", templateId: "release-v1", generatedAt: "2026-11-20T08:00:00Z", sourceFingerprint: "b".repeat(64), taskSnapshotFingerprint: "b".repeat(64), fingerprint: "a".repeat(64), status: "ready", targetIds: ["home-ios", "home-android"],
 model: { document: { projectName: "Neewer Home", taskTitle: "Home 客户端回归", reportTitle: "NEEWER Home 测试报告", testType: "版本回归", clientVersions: ["Android V2.1.8", "iOS V2.2.4"], owner: "测试主责", testSupports: ["测试支撑"], developers: ["研发人员"], generatedAt: "2026-11-20T08:00:00Z", templateId: "release-v1", ruleSetId: "home-rule", ruleSetVersion: 1 }, conclusion: { status: "pending", unresolvedBugCount: 1, reviewText: "请结合遗留缺陷评估本次发布。", gateReasons: ["风险结论尚待确认"] }, risks: ["弱网下的登录重试问题尚未修复。"], versionContents: [{ title: "登录体验优化", source: "requirements" }], regressionScopeText: "登录、注册、注销、密码找回", compatibilitySystems: [{ targetId: "home-ios", platform: "ios", systemId: "ios", versionId: "ios-26", system: "iOS", version: "26" }, { targetId: "home-android", platform: "android", systemId: "android", versionId: "android-16", system: "Android", version: "16" }], bugs: [{ id: 1001, title: "登录页在弱网下未显示重试入口", priority: 1, severity: 2, status: "active", owner: "研发人员", url: "https://zentao.example.test/bug-view-1001.html", openedAt: "2026-11-10T01:00:00Z" }], platformResults: [{ targetId: "home-ios", platform: "ios", name: "iOS", progress: "install-running", status: "completed" }, { targetId: "home-android", platform: "android", name: "Android", progress: "install-running", status: "completed" }], dataQualityWarnings: ["兼容系统范围来自测试方案配置。"] },
};
