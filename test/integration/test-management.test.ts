import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createRelayApplication } from "../../src/application.js";
import { normalizeTestRun, TestRunValidationError } from "../../src/testing/normalizer.js";
import { createTestManagementModule } from "../../src/testing/module.js";
import { InMemoryTestRunRepository } from "../../src/testing/repository.js";
import { TestManagementService } from "../../src/testing/service.js";
import { testRunInput } from "../helpers/test-run-fixture.js";

describe("test management", () => {
  it("normalizes suites and derives run status and counts", () => {
    const run = normalizeTestRun(testRunInput());

    assert.equal(run.id, "jenkins:relayhub:ci-100");
    assert.equal(run.status, "failed");
    assert.equal(run.durationMs, 2000);
    assert.deepEqual(run.counts, { total: 3, passed: 1, failed: 1, skipped: 1, error: 0 });
    assert.equal(run.suites[0]?.durationMs, 750);
  });

  it("rejects inconsistent or malformed CI results", () => {
    assert.throws(
      () => normalizeTestRun(testRunInput({ status: "passed" })),
      (error: unknown) => error instanceof TestRunValidationError && /conflicts/.test(error.message),
    );
    assert.throws(
      () => normalizeTestRun(testRunInput({ completedAt: "2025-12-31T23:59:59Z" })),
      /must not be before/,
    );
  });

  it("queries, summarizes, and protects repository values from mutation", async () => {
    const repository = new InMemoryTestRunRepository();
    const service = new TestManagementService(repository);
    const failed = normalizeTestRun(testRunInput());
    const passed = normalizeTestRun(testRunInput({
      externalId: "ci-101",
      branch: "release",
      completedAt: "2026-01-02T00:00:02Z",
      suites: [{ name: "unit", cases: [{ name: "passes", status: "passed", durationMs: 100 }] }],
    }));
    await service.save(failed);
    await service.save(passed);

    const releaseRuns = await service.query({ branch: "release" });
    releaseRuns[0]!.project = "mutated";
    const aggregate = await service.summarize({ project: "relayhub" });

    assert.equal((await service.get(passed.id)).project, "relayhub");
    assert.equal(aggregate.runs, 2);
    assert.equal(aggregate.failedRuns, 1);
    assert.equal(aggregate.counts.total, 4);
    assert.equal(aggregate.passRate, 66.67);
  });

  it("exposes ingestion, queries, summaries, and quality gates as capabilities", async () => {
    const application = createRelayApplication([createTestManagementModule()]);
    const observed: string[] = [];
    application.events.subscribe("test_run", (event) => { observed.push(event.dedupKey); });

    const ingested = await application.capabilities.invoke("tests.runs.ingest", testRunInput()) as { id: string };
    const queried = await application.capabilities.invoke("tests.runs.query", { branch: "main" }) as unknown[];
    const summary = await application.capabilities.invoke("tests.runs.summary", {}) as { failedRuns: number };
    const gate = await application.capabilities.invoke("tests.quality-gate.evaluate", {
      runId: ingested.id,
      policy: { maxFailedCases: 0, minPassRate: 90 },
    }) as { passed: boolean; violations: unknown[] };

    assert.equal(queried.length, 1);
    assert.equal(summary.failedRuns, 1);
    assert.equal(gate.passed, false);
    assert.equal(gate.violations.length, 2);
    assert.deepEqual(observed, ["jenkins:test_run:relayhub:ci-100"]);
    assert(application.capabilities.list().some((item) => item.name === "tests.runs.ingest" && item.access === "action"));

    await application.dispose();
  });

  it("upserts retried CI runs by their stable external id", async () => {
    const application = createRelayApplication([createTestManagementModule()]);
    await application.capabilities.invoke("tests.runs.ingest", testRunInput({ id: "first-id" }));
    await application.capabilities.invoke("tests.runs.ingest", testRunInput({ id: "retry-id" }));

    const runs = await application.capabilities.invoke("tests.runs.query", {}) as Array<{ id: string }>;
    assert.equal(runs.length, 1);
    assert.equal(runs[0]?.id, "retry-id");
    await application.dispose();
  });
});
