import { exactPath, type ApiResponse } from "../core/http-routes.js";
import type { RelayModule } from "../core/module.js";
import type { EventQuery, EventRepository } from "./repository.js";
import type { EventSource, EventType } from "./types.js";

const EVENT_TYPES: EventType[] = ["push", "pull_request", "pipeline", "test_run", "release", "qa_digest", "qa_web_digest", "web_tasks", "publication_review", "zentao_bug_created", "zentao_bug_updated", "task_assignment", "task_notification", "phone_loan", "overtime_reminder"];
const EVENT_SOURCES: EventSource[] = ["github", "gitlab", "jenkins", "api", "zentao", "dingtalk_table"];

function queryFrom(input: unknown): EventQuery {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("event query must be an object");
  const source = input as Record<string, unknown>;
  const query: EventQuery = {};
  if (source.type !== undefined) {
    if (typeof source.type !== "string" || !EVENT_TYPES.includes(source.type as EventType)) throw new Error("invalid event type");
    query.type = source.type as EventType;
  }
  if (source.source !== undefined) {
    if (typeof source.source !== "string" || !EVENT_SOURCES.includes(source.source as EventSource)) throw new Error("invalid event source");
    query.source = source.source as EventSource;
  }
  if (source.repository !== undefined) {
    if (typeof source.repository !== "string" || !source.repository.trim()) throw new Error("repository must be a string");
    query.repository = source.repository.trim();
  }
  if (source.limit !== undefined) {
    if (!Number.isInteger(source.limit) || (source.limit as number) < 1 || (source.limit as number) > 100) {
      throw new Error("limit must be an integer between 1 and 100");
    }
    query.limit = source.limit as number;
  }
  return query;
}

export function createEventHistoryModule(repository: EventRepository): RelayModule {
  return {
    name: "event-history",
    register({ events, capabilities, http }) {
      const unsubscribe = events.subscribe("*", (event) => repository.save(event));
      const unregisterCapability = capabilities.register({
        name: "audit.events.query",
        description: "Query persisted domain events for audit and diagnostics.",
        access: "read",
        inputSchema: {
          type: "object",
          properties: {
            type: { type: "string", enum: EVENT_TYPES },
            source: { type: "string", enum: EVENT_SOURCES },
            repository: { type: "string" },
            limit: { type: "integer", minimum: 1, maximum: 100 },
          },
          additionalProperties: false,
        },
        execute: (input) => repository.query(queryFrom(input)),
      });
      const unregisterRoute = http.register({
        access: "authenticated", requiredPermissions: ["audit:read"],
        id: "audit.events.query",
        method: "GET",
        match: exactPath("/api/v1/events"),
        async handle(request): Promise<ApiResponse> {
          try {
            return { status: 200, body: await repository.query(queryFrom({
              type: request.url.searchParams.get("type") ?? undefined,
              source: request.url.searchParams.get("source") ?? undefined,
              repository: request.url.searchParams.get("repository") ?? undefined,
              limit: request.url.searchParams.has("limit") ? Number(request.url.searchParams.get("limit")) : undefined,
            })) };
          } catch (error) {
            return { status: 400, body: { error: error instanceof Error ? error.message : "invalid event query" } };
          }
        },
      });
      return () => { unsubscribe(); unregisterRoute(); unregisterCapability(); };
    },
  };
}
