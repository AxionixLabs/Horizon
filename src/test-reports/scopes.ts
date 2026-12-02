import type { DeletedTestReport, ReportScopeInput, ReportTaskScope, TestReport } from "./types.js";

/** Old snapshots are a single scope; never rewrite their frozen content. */
export function reportScopes(report: Pick<TestReport | DeletedTestReport, "candidateId" | "targetIds" | "scopes">): ReportScopeInput[] {
  return report.scopes ?? [{ candidateId: report.candidateId, targetIds: report.targetIds }];
}

export function frozenReportScopes(report: TestReport): ReportTaskScope[] {
  return report.scopes ?? [{ candidateId: report.candidateId, targetIds: report.targetIds, taskSnapshotFingerprint: report.taskSnapshotFingerprint }];
}

export function reportContains(report: TestReport | DeletedTestReport, candidateId: string, targetId?: string): boolean {
  return reportScopes(report).some(scope => scope.candidateId === candidateId && (!targetId || scope.targetIds.includes(targetId)));
}

export function scopeKeys(report: Pick<TestReport | DeletedTestReport, "candidateId" | "targetIds" | "scopes">): string[] {
  return reportScopes(report).flatMap(scope => scope.targetIds.map(targetId => JSON.stringify([scope.candidateId, targetId])));
}

export function normalizedScopes(scopes: ReportScopeInput[]): ReportScopeInput[] {
  return scopes.map(scope => ({ candidateId: scope.candidateId, targetIds: [...scope.targetIds].sort() }))
    .sort((a, b) => a.candidateId.localeCompare(b.candidateId));
}
