import type { EventSource } from "../events/types.js";

export type TestCaseStatus = "passed" | "failed" | "skipped" | "error";
export type TestRunStatus = "passed" | "failed" | "error" | "cancelled";

export interface TestCaseResult {
  id: string;
  name: string;
  status: TestCaseStatus;
  durationMs: number;
  className?: string;
  file?: string;
  message?: string;
}

export interface TestSuiteResult {
  name: string;
  durationMs: number;
  cases: TestCaseResult[];
}

export interface TestCounts {
  total: number;
  passed: number;
  failed: number;
  skipped: number;
  error: number;
}

export interface TestRun {
  id: string;
  externalId: string;
  project: string;
  source: EventSource;
  status: TestRunStatus;
  startedAt: string;
  completedAt: string;
  durationMs: number;
  suites: TestSuiteResult[];
  counts: TestCounts;
  repository?: string;
  branch?: string;
  commit?: string;
  triggeredBy?: string;
  url?: string;
  metadata: Record<string, unknown>;
}

export interface TestRunQuery {
  project?: string;
  repository?: string;
  branch?: string;
  status?: TestRunStatus;
  limit?: number;
}

export interface TestRunAggregate {
  runs: number;
  failedRuns: number;
  durationMs: number;
  passRate: number;
  counts: TestCounts;
}

export interface QualityGatePolicy {
  maxFailedCases?: number;
  maxErrorCases?: number;
  minPassRate?: number;
  maxDurationMs?: number;
}

export interface QualityGateViolation {
  metric: "runStatus" | "failedCases" | "errorCases" | "passRate" | "durationMs";
  actual: number | TestRunStatus;
  expected: number | TestRunStatus;
  message: string;
}

export interface QualityGateResult {
  passed: boolean;
  runId: string;
  policy: Required<Omit<QualityGatePolicy, "maxDurationMs">> & Pick<QualityGatePolicy, "maxDurationMs">;
  violations: QualityGateViolation[];
}
