import { createHash, randomUUID } from "node:crypto";
import type { DomainEvent, EventSource } from "./types.js";

type Json = Record<string, unknown>;

function object(value: unknown): Json {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Json : {};
}

function at(source: Json, ...path: string[]): unknown {
  let current: unknown = source;
  for (const key of path) current = object(current)[key];
  return current;
}

function text(value: unknown, fallback = ""): string {
  return typeof value === "string" && value.trim() ? value.trim() : fallback;
}

function commitSummary(value: unknown): Json {
  const summary = { ...object(value) };
  delete summary.added;
  delete summary.modified;
  delete summary.removed;
  return summary;
}

export function normalizePushEvent(
  payload: unknown,
  source: Extract<EventSource, "github" | "gitlab">,
): DomainEvent {
  const body = object(payload);
  const repository = text(at(body, "repository", "name"), text(at(body, "project", "name"), "未知仓库"));
  const branch = text(body.ref, "未知分支").replace(/^refs\/(?:heads|tags)\//, "");
  const actor = text(body.user_name,
    text(body.user_username,
      text(at(body, "head_commit", "author", "name"),
        text(at(body, "pusher", "name"), text(at(body, "sender", "login"), "未知用户")))));
  const commits = Array.isArray(body.commits) ? body.commits.map(object) : [];
  const lastCommit = commits.at(-1);
  const commit = text(body.after,
    text(at(body, "head_commit", "id"), text(lastCommit?.id, text(lastCommit?.sha))));
  const occurredAt = text(body.event_created_at,
    text(body.timestamp, text(at(body, "head_commit", "timestamp"), new Date().toISOString())));
  // File lists are irrelevant to notifications and can dominate event storage and queue payloads.
  const summary = { ...body };
  if (Array.isArray(body.commits)) summary.commits = body.commits.map(commitSummary);
  if (body.head_commit) summary.head_commit = commitSummary(body.head_commit);
  const fallbackIdentity = createHash("sha256").update(JSON.stringify({ repository, branch, commits: summary.commits ?? [] })).digest("hex");

  return {
    id: randomUUID(),
    type: "push",
    source,
    occurredAt,
    repository,
    branch,
    actor,
    commit,
    dedupKey: `${source}:push:${repository}:${text(body.after, commit || fallbackIdentity)}`,
    payload: summary,
  };
}
