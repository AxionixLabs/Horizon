import { normalizePipelineFailure } from "../../src/events/pipeline.js";
import type { FailureEvidence } from "../../src/pipeline/evidence.js";

export const project = "neewer/shared-tech/Neewer.Project.Docs";
export function pipelineHook() {
  return { object_attributes: { id: 34, status: "failed", ref: "main", sha: "a".repeat(40), finished_at: "2026-09-22T09:00:00Z" },
    project: { name: "Docs", path_with_namespace: project, web_url: "http://gitlab.example/docs" },
    builds: [{ id: 12, name: "manuals_release", stage: "release", status: "failed", failure_reason: "script_failure" }] };
}
export const pipelineEvent = () => normalizePipelineFailure(pipelineHook())!;
export const failureEvidence = (): FailureEvidence => ({ schemaVersion: 1, repository: project, pipelineId: 34, jobId: 12,
  jobName: "manuals_release", stage: "release", commit: "a".repeat(40), step: "activate", exitCode: 1,
  occurredAt: "2026-09-22T09:00:00Z", excerpt: "Error: container did not pass health check", truncated: false,
  deployment: { activation: "failed", rollback: "succeeded", releaseId: "new-release", observedRelease: "old-release", observedAt: "2026-09-22T09:00:00Z" } });
