import type { TestRunRepository } from "./repository.js";
import { TestRunValidationError } from "./normalizer.js";
import type {
  QualityGatePolicy,
  QualityGateResult,
  QualityGateViolation,
  TestCounts,
  TestRun,
  TestRunAggregate,
  TestRunQuery,
} from "./types.js";

export class TestRunNotFoundError extends Error {
  constructor(id: string) {
    super(`test run '${id}' was not found`);
    this.name = "TestRunNotFoundError";
  }
}

function passRate(counts: TestCounts): number {
  const executed = counts.passed + counts.failed + counts.error;
  return executed === 0 ? 100 : Number(((counts.passed / executed) * 100).toFixed(2));
}

function policyNumber(value: number | undefined, fallback: number, name: string, maximum?: number): number {
  const result = value ?? fallback;
  if (!Number.isFinite(result) || result < 0 || (maximum !== undefined && result > maximum)) {
    throw new TestRunValidationError(`${name} is outside its allowed range`);
  }
  return result;
}

export class TestManagementService {
  constructor(private readonly repository: TestRunRepository) {}

  async save(run: TestRun): Promise<TestRun> {
    await this.repository.save(run);
    return run;
  }

  async get(id: string): Promise<TestRun> {
    const run = await this.repository.findById(id);
    if (!run) throw new TestRunNotFoundError(id);
    return run;
  }

  query(filter: TestRunQuery = {}): Promise<TestRun[]> {
    return this.repository.query(filter);
  }

  async summarize(filter: TestRunQuery = {}): Promise<TestRunAggregate> {
    const runs = await this.repository.query({ ...filter, limit: filter.limit ?? 100 });
    const counts: TestCounts = { total: 0, passed: 0, failed: 0, skipped: 0, error: 0 };
    let durationMs = 0;
    let failedRuns = 0;
    for (const run of runs) {
      counts.total += run.counts.total;
      counts.passed += run.counts.passed;
      counts.failed += run.counts.failed;
      counts.skipped += run.counts.skipped;
      counts.error += run.counts.error;
      durationMs += run.durationMs;
      if (run.status !== "passed") failedRuns += 1;
    }
    return { runs: runs.length, failedRuns, durationMs, passRate: passRate(counts), counts };
  }

  async evaluateQualityGate(runId: string, input: QualityGatePolicy = {}): Promise<QualityGateResult> {
    const run = await this.get(runId);
    const policy: QualityGateResult["policy"] = {
      maxFailedCases: policyNumber(input.maxFailedCases, 0, "maxFailedCases"),
      maxErrorCases: policyNumber(input.maxErrorCases, 0, "maxErrorCases"),
      minPassRate: policyNumber(input.minPassRate, 100, "minPassRate", 100),
      maxDurationMs: input.maxDurationMs === undefined
        ? undefined : policyNumber(input.maxDurationMs, 0, "maxDurationMs"),
    };
    const violations: QualityGateViolation[] = [];
    const actualPassRate = passRate(run.counts);
    if (run.status === "cancelled") {
      violations.push({ metric: "runStatus", actual: run.status, expected: "passed",
        message: "cancelled test runs cannot pass a quality gate" });
    }
    if (run.counts.failed > policy.maxFailedCases) {
      violations.push({ metric: "failedCases", actual: run.counts.failed, expected: policy.maxFailedCases,
        message: `failed cases ${run.counts.failed} exceed ${policy.maxFailedCases}` });
    }
    if (run.counts.error > policy.maxErrorCases) {
      violations.push({ metric: "errorCases", actual: run.counts.error, expected: policy.maxErrorCases,
        message: `error cases ${run.counts.error} exceed ${policy.maxErrorCases}` });
    }
    if (actualPassRate < policy.minPassRate) {
      violations.push({ metric: "passRate", actual: actualPassRate, expected: policy.minPassRate,
        message: `pass rate ${actualPassRate}% is below ${policy.minPassRate}%` });
    }
    if (policy.maxDurationMs !== undefined && run.durationMs > policy.maxDurationMs) {
      violations.push({ metric: "durationMs", actual: run.durationMs, expected: policy.maxDurationMs,
        message: `duration ${run.durationMs}ms exceeds ${policy.maxDurationMs}ms` });
    }
    return { passed: violations.length === 0, runId, policy, violations };
  }
}
