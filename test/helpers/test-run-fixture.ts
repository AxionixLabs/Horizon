export function testRunInput(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    externalId: "ci-100",
    project: "relayhub",
    source: "jenkins",
    repository: "relayhub",
    branch: "main",
    commit: "abcdef12",
    triggeredBy: "alice",
    startedAt: "2026-01-01T00:00:00Z",
    completedAt: "2026-01-01T00:00:02Z",
    suites: [{
      name: "unit",
      cases: [
        { name: "formats push", status: "passed", durationMs: 500 },
        { name: "delivers message", status: "failed", durationMs: 250, message: "expected 200" },
        { name: "legacy adapter", status: "skipped", durationMs: 0 },
      ],
    }],
    ...overrides,
  };
}
