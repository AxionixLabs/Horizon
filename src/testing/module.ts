import { randomUUID } from "node:crypto";
import { exactPath, type ApiResponse } from "../core/http-routes.js";
import type { RelayModule } from "../core/module.js";
import type { DomainEvent } from "../events/types.js";
import { normalizeTestRun, TestRunValidationError, type TestRunDefaults } from "./normalizer.js";
import { InMemoryTestRunRepository, type TestRunRepository } from "./repository.js";
import { TestManagementService, TestRunNotFoundError } from "./service.js";
import type { QualityGatePolicy, TestRun, TestRunQuery, TestRunStatus } from "./types.js";
import { PLATFORM_BRAND } from "../branding.js";

type Json = Record<string, unknown>;

function object(value: unknown, name: string): Json {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new TestRunValidationError(`${name} must be an object`);
  }
  return value as Json;
}

function string(value: unknown, name: string): string {
  if (typeof value !== "string" || !value.trim()) throw new TestRunValidationError(`${name} is required`);
  return value.trim();
}

function queryFrom(input: unknown): TestRunQuery {
  const source = object(input, "test run query");
  const result: TestRunQuery = {};
  for (const key of ["project", "repository", "branch"] as const) {
    if (source[key] !== undefined) result[key] = string(source[key], key);
  }
  if (source.status !== undefined) {
    const status = string(source.status, "status");
    if (!["passed", "failed", "error", "cancelled"].includes(status)) {
      throw new TestRunValidationError(`unsupported test run status '${status}'`);
    }
    result.status = status as TestRunStatus;
  }
  if (source.limit !== undefined) {
    if (!Number.isInteger(source.limit) || (source.limit as number) < 1 || (source.limit as number) > 100) {
      throw new TestRunValidationError("limit must be an integer between 1 and 100");
    }
    result.limit = source.limit as number;
  }
  return result;
}

function eventFor(run: TestRun): DomainEvent<TestRun> {
  return {
    id: randomUUID(),
    type: "test_run",
    source: run.source,
    occurredAt: run.completedAt,
    repository: run.repository,
    branch: run.branch,
    actor: run.triggeredBy,
    commit: run.commit,
    dedupKey: `${run.source}:test_run:${run.project}:${run.externalId}`,
    payload: run,
  };
}

function defaultsFrom(event: DomainEvent): TestRunDefaults {
  return {
    source: event.source,
    repository: event.repository,
    branch: event.branch,
    commit: event.commit,
    triggeredBy: event.actor,
    completedAt: event.occurredAt,
  };
}

const EMPTY_OBJECT_SCHEMA = { type: "object", additionalProperties: false };
const TEST_RUN_QUERY_SCHEMA = {
  type: "object",
  properties: {
    project: { type: "string" },
    repository: { type: "string" },
    branch: { type: "string" },
    status: { type: "string", enum: ["passed", "failed", "error", "cancelled"] },
    limit: { type: "integer", minimum: 1, maximum: 100 },
  },
  additionalProperties: false,
};
const TEST_RUN_SCHEMA = {
  type: "object",
  properties: {
    id: { type: "string" },
    externalId: { type: "string" },
    project: { type: "string" },
    source: { type: "string", enum: ["github", "gitlab", "jenkins", "api"] },
    status: { type: "string", enum: ["passed", "failed", "error", "cancelled"] },
    startedAt: { type: "string", format: "date-time" },
    completedAt: { type: "string", format: "date-time" },
    durationMs: { type: "number", minimum: 0 },
    repository: { type: "string" },
    branch: { type: "string" },
    commit: { type: "string" },
    triggeredBy: { type: "string" },
    url: { type: "string" },
    metadata: { type: "object" },
    suites: {
      type: "array",
      items: {
        type: "object",
        properties: {
          name: { type: "string" },
          durationMs: { type: "number", minimum: 0 },
          cases: {
            type: "array",
            items: {
              type: "object",
              properties: {
                id: { type: "string" },
                name: { type: "string" },
                status: { type: "string", enum: ["passed", "failed", "skipped", "error"] },
                durationMs: { type: "number", minimum: 0 },
                className: { type: "string" },
                file: { type: "string" },
                message: { type: "string" },
              },
              required: ["name", "status"],
            },
          },
        },
        required: ["name", "cases"],
      },
    },
  },
  required: ["externalId", "project", "startedAt", "completedAt"],
};

export function createTestManagementModule(
  repository: TestRunRepository = new InMemoryTestRunRepository(),
): RelayModule {
  const service = new TestManagementService(repository);
  return {
    name: "test-management",
    register({ events, capabilities, http }) {
      const cleanups: Array<() => void> = [];
      cleanups.push(events.subscribe("test_run", async (event) => {
        await service.save(normalizeTestRun(event.payload, defaultsFrom(event)));
      }));
      cleanups.push(capabilities.register({
        name: "tests.runs.ingest",
        description: "Ingest a normalized CI test run and publish a test_run event.",
        access: "action",
        inputSchema: TEST_RUN_SCHEMA,
        async execute(input) {
          const run = normalizeTestRun(input);
          await events.publish(eventFor(run));
          return service.get(run.id);
        },
      }));
      cleanups.push(capabilities.register({
        name: "tests.runs.get",
        description: `Get one test run by its ${PLATFORM_BRAND.name} id.`,
        access: "read",
        inputSchema: { type: "object", properties: { id: { type: "string" } }, required: ["id"], additionalProperties: false },
        execute: (input) => service.get(string(object(input, "input").id, "id")),
      }));
      cleanups.push(capabilities.register({
        name: "tests.runs.query",
        description: "Query test runs by project, repository, branch, or status.",
        access: "read",
        inputSchema: TEST_RUN_QUERY_SCHEMA,
        execute: (input) => service.query(queryFrom(input)),
      }));
      cleanups.push(capabilities.register({
        name: "tests.runs.summary",
        description: "Aggregate test counts, pass rate, duration, and failed runs.",
        access: "read",
        inputSchema: TEST_RUN_QUERY_SCHEMA,
        execute: (input) => service.summarize(queryFrom(input)),
      }));
      cleanups.push(capabilities.register({
        name: "tests.quality-gate.evaluate",
        description: "Evaluate a test run against deterministic release quality thresholds.",
        access: "read",
        inputSchema: {
          type: "object",
          properties: { runId: { type: "string" }, policy: { type: "object" } },
          required: ["runId"],
          additionalProperties: false,
        },
        execute(input) {
          const source = object(input, "input");
          const policy = source.policy === undefined ? {} : object(source.policy, "policy") as QualityGatePolicy;
          return service.evaluateQualityGate(string(source.runId, "runId"), policy);
        },
      }));
      cleanups.push(capabilities.register({
        name: "tests.capabilities",
        description: "Describe the test-management operations available to an Agent.",
        access: "read",
        inputSchema: EMPTY_OBJECT_SCHEMA,
        execute: () => ({
          ingestion: ["tests.runs.ingest"],
          queries: ["tests.runs.get", "tests.runs.query", "tests.runs.summary"],
          gates: ["tests.quality-gate.evaluate"],
        }),
      }));
      const api = async (operation: () => Promise<unknown>, successStatus = 200): Promise<ApiResponse> => {
        try {
          return { status: successStatus, body: await operation() };
        } catch (error) {
          const message = error instanceof Error ? error.message : "invalid test management request";
          if (error instanceof TestRunNotFoundError) return { status: 404, body: { error: message } };
          if (error instanceof TestRunValidationError) return { status: 400, body: { error: message } };
          throw error;
        }
      };
      cleanups.push(http.register({
        id: "tests.runs.ingest",
        method: "POST",
        match: exactPath("/api/v1/test-runs"),
        handle: (request) => api(() => capabilities.invoke("tests.runs.ingest", request.body), 201),
      }));
      cleanups.push(http.register({
        id: "tests.runs.query",
        method: "GET",
        match: exactPath("/api/v1/test-runs"),
        handle: (request) => api(() => capabilities.invoke("tests.runs.query", {
          project: request.url.searchParams.get("project") ?? undefined,
          repository: request.url.searchParams.get("repository") ?? undefined,
          branch: request.url.searchParams.get("branch") ?? undefined,
          status: request.url.searchParams.get("status") ?? undefined,
          limit: request.url.searchParams.has("limit") ? Number(request.url.searchParams.get("limit")) : undefined,
        })),
      }));
      cleanups.push(http.register({
        id: "tests.runs.get",
        method: "GET",
        match(pathname) {
          const match = /^\/api\/v1\/test-runs\/([^/]+)$/.exec(pathname);
          return match?.[1] ? { id: decodeURIComponent(match[1]) } : undefined;
        },
        handle: (_request, params) => api(() => capabilities.invoke("tests.runs.get", { id: params.id })),
      }));
      cleanups.push(http.register({
        id: "tests.quality-gate.evaluate",
        method: "POST",
        match(pathname) {
          const match = /^\/api\/v1\/test-runs\/([^/]+)\/quality-gate$/.exec(pathname);
          return match?.[1] ? { id: decodeURIComponent(match[1]) } : undefined;
        },
        handle: (request, params) => api(() => capabilities.invoke("tests.quality-gate.evaluate", {
          runId: params.id,
          policy: request.body,
        })),
      }));
      return () => { for (const cleanup of cleanups.reverse()) cleanup(); };
    },
  };
}
