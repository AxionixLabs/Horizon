import type { ReportRuleSet } from "./types.js";

export function createNeewerHomeRuleSet(timestamp = "2026-11-19T00:00:00.000Z"): ReportRuleSet {
  return {
    id: "neewer-home-app-v2.1.8-v2.2.4",
    projectName: "Neewer Home",
    zentaoProductId: 18,
    templateId: "neewer-test-report-v2",
    version: 1,
    enabled: true,
    title: "NEEWER Home 测试报告",
    testType: "APP 端测试",
    clientVersions: [],
    versionContentSource: "requirements-document",
    versionContents: [],
    regressionScopeSource: "settings",
    regressionScope: [],
    riskWarnings: [],
    compatibilityTargets: [],
    unresolvedBugStatuses: ["active"],
    defaultConclusion: "pending",
    defaultReviewText: "发布结论待风险复核与签发确认。",
    createdAt: timestamp,
    updatedAt: timestamp,
  };
}

export function defaultRuleSets(timestamp?: string): ReportRuleSet[] {
  return [createNeewerHomeRuleSet(timestamp)];
}
