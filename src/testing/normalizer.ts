import type { EventSource } from "../events/types.js";
import type {
  TestCaseResult,
  TestCaseStatus,
  TestCounts,
  TestRun,
  TestRunStatus,
  TestSuiteResult,
} from "./types.js";

type Json = Record<string, unknown>;

const EVENT_SOURCES = new Set<EventSource>(["github", "gitlab", "jenkins", "api"]);
const CASE_STATUSES = new Set<TestCaseStatus>(["passed", "failed", "skipped", "error"]);
const RUN_STATUSES = new Set<TestRunStatus>(["passed", "failed", "error", "cancelled"]);

export class TestRunValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TestRunValidationError";
  }
}

export interface TestRunDefaults {
  source?: EventSource;
  repository?: string;
  branch?: string;
  commit?: string;
  triggeredBy?: string;
  completedAt?: string;
}

function object(value: unknown, path: string): Json {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new TestRunValidationError(`${path} must be an object`);
  }
  return value as Json;
}

function requiredString(source: Json, key: string, path = key): string {
  const value = source[key];
  if (typeof value !== "string" || !value.trim()) throw new TestRunValidationError(`${path} is required`);
  return value.trim();
}

function optionalString(source: Json, key: string): string | undefined {
  const value = source[key];
  if (value === undefined || value === null || value === "") return undefined;
  if (typeof value !== "string") throw new TestRunValidationError(`${key} must be a string`);
  return value.trim() || undefined;
}

function nonNegativeNumber(value: unknown, path: string, fallback?: number): number {
  if (value === undefined && fallback !== undefined) return fallback;
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    throw new TestRunValidationError(`${path} must be a non-negative number`);
  }
  return value;
}

function dateTime(value: string, path: string): string {
  if (!Number.isFinite(Date.parse(value))) throw new TestRunValidationError(`${path} must be an ISO date-time`);
  return value;
}

function parseCase(value: unknown, suiteName: string, index: number): TestCaseResult {
  const source = object(value, `suites.${suiteName}.cases[${index}]`);
  const name = requiredString(source, "name", `suites.${suiteName}.cases[${index}].name`);
  const statusValue = requiredString(source, "status", `suites.${suiteName}.cases[${index}].status`);
  if (!CASE_STATUSES.has(statusValue as TestCaseStatus)) {
    throw new TestRunValidationError(`unsupported test case status '${statusValue}'`);
  }
  return {
    id: optionalString(source, "id") ?? `${suiteName}:${index}:${name}`,
    name,
    status: statusValue as TestCaseStatus,
    durationMs: nonNegativeNumber(source.durationMs, `suites.${suiteName}.cases[${index}].durationMs`, 0),
    className: optionalString(source, "className"),
    file: optionalString(source, "file"),
    message: optionalString(source, "message"),
  };
}

function parseSuite(value: unknown, index: number): TestSuiteResult {
  const source = object(value, `suites[${index}]`);
  const name = requiredString(source, "name", `suites[${index}].name`);
  if (!Array.isArray(source.cases)) throw new TestRunValidationError(`suites[${index}].cases must be an array`);
  const cases = source.cases.map((item, caseIndex) => parseCase(item, name, caseIndex));
  const calculatedDuration = cases.reduce((sum, item) => sum + item.durationMs, 0);
  return {
    name,
    durationMs: nonNegativeNumber(source.durationMs, `suites[${index}].durationMs`, calculatedDuration),
    cases,
  };
}

function count(suites: TestSuiteResult[]): TestCounts {
  const counts: TestCounts = { total: 0, passed: 0, failed: 0, skipped: 0, error: 0 };
  for (const suite of suites) {
    for (const testCase of suite.cases) {
      counts.total += 1;
      counts[testCase.status] += 1;
    }
  }
  return counts;
}

function runStatus(source: Json, counts: TestCounts): TestRunStatus {
  const derived: TestRunStatus = counts.error > 0 ? "error" : counts.failed > 0 ? "failed" : "passed";
  const explicit = optionalString(source, "status");
  if (!explicit) return derived;
  if (!RUN_STATUSES.has(explicit as TestRunStatus)) {
    throw new TestRunValidationError(`unsupported test run status '${explicit}'`);
  }
  if (explicit !== "cancelled" && explicit !== derived) {
    throw new TestRunValidationError(`test run status '${explicit}' conflicts with its case results`);
  }
  return explicit as TestRunStatus;
}

export function normalizeTestRun(input: unknown, defaults: TestRunDefaults = {}): TestRun {
  const source = object(input, "test run");
  const project = optionalString(source, "project") ?? defaults.repository;
  if (!project) throw new TestRunValidationError("project is required");
  const sourceValue = optionalString(source, "source") ?? defaults.source ?? "api";
  if (!EVENT_SOURCES.has(sourceValue as EventSource)) {
    throw new TestRunValidationError(`unsupported test run source '${sourceValue}'`);
  }
  const idValue = optionalString(source, "id");
  const externalId = optionalString(source, "externalId") ?? idValue;
  if (!externalId) throw new TestRunValidationError("externalId is required");
  const startedAt = dateTime(requiredString(source, "startedAt"), "startedAt");
  const completedAtValue = optionalString(source, "completedAt") ?? defaults.completedAt;
  if (!completedAtValue) throw new TestRunValidationError("completedAt is required");
  const completedAt = dateTime(completedAtValue, "completedAt");
  const calculatedDuration = Date.parse(completedAt) - Date.parse(startedAt);
  if (calculatedDuration < 0) throw new TestRunValidationError("completedAt must not be before startedAt");
  if (source.suites !== undefined && !Array.isArray(source.suites)) {
    throw new TestRunValidationError("suites must be an array");
  }
  const suites = (source.suites ?? []).map((item, index) => parseSuite(item, index));
  const counts = count(suites);
  const metadataValue = source.metadata === undefined ? {} : object(source.metadata, "metadata");

  return {
    id: idValue ?? `${sourceValue}:${project}:${externalId}`,
    externalId,
    project,
    source: sourceValue as EventSource,
    status: runStatus(source, counts),
    startedAt,
    completedAt,
    durationMs: nonNegativeNumber(source.durationMs, "durationMs", calculatedDuration),
    suites,
    counts,
    repository: optionalString(source, "repository") ?? defaults.repository,
    branch: optionalString(source, "branch") ?? defaults.branch,
    commit: optionalString(source, "commit") ?? defaults.commit,
    triggeredBy: optionalString(source, "triggeredBy") ?? defaults.triggeredBy,
    url: optionalString(source, "url"),
    metadata: structuredClone(metadataValue),
  };
}
