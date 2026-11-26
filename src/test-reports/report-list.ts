import type { TestReport, TestReportSummary } from "./types.js";
import { createHash } from "node:crypto";

/** Confirmation binds to the reviewed/signed snapshot, not read-time eligibility. */
export function reportDeletionVersion(report: TestReport): string {
  return createHash("sha256").update(JSON.stringify([report.id, report.fingerprint, report.reviewRevision ?? 0,
    report.approvalState ?? "pending-signature", report.signedAt ?? null,
    (report.signatures ?? []).map(signature => [signature.userId, signature.role, signature.signedAt, signature.reviewRevision ?? 0])])).digest("hex");
}

/** The directory never sends the frozen document, BUG content or review history. */
export function summarizeReport(report: TestReport, isLatest: boolean): TestReportSummary {
  return {
    id: report.id, candidateId: report.candidateId, projectId: report.projectId, projectName: report.projectName,
    reportTitle: report.model.document.reportTitle, taskTitle: report.model.document.taskTitle, owner: report.model.document.owner,
    platforms: [...new Set(report.model.platformResults.map(result => result.platform))], generatedAt: report.generatedAt,
    approvalState: report.approvalState === "signed" ? "signed" : "pending-signature",
    ...(report.signedAt ? { signedAt: report.signedAt } : {}),
    signers: (report.signatures ?? []).map(signature => signature.displayName), reviewCount: report.bugReviews?.length ?? 0, isLatest,
    deletionVersion: reportDeletionVersion(report),
  };
}
