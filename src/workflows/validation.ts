import { createHash } from "node:crypto";
import type { FactSnapshot, Json, JsonObject, WorkArtifact, WorkFact, WorkScope } from "./types.js";
import { WorkflowError } from "./types.js";

export const LIMITS = { jsonBytes: 64_000, facts: 200, snapshotBytes: 120_000, actions: 20, ids: 100 } as const;
export function fail(code = "invalid_input"): never { throw new WorkflowError(code); }
export function json(value: unknown, maxBytes: number = LIMITS.jsonBytes): Json {
  let nodes = 0;
  const visit = (item: unknown, depth: number): Json => {
    if (++nodes > 20_000 || depth > 16) return fail();
    if (item === null || typeof item === "boolean" || typeof item === "string") return item;
    if (typeof item === "number" && Number.isFinite(item)) return item;
    if (Array.isArray(item)) return Array.from(item, value => visit(value, depth + 1));
    if (item && typeof item === "object" && Object.getPrototypeOf(item) === Object.prototype) {
      const result: JsonObject = {};
      for (const [key, entry] of Object.entries(item)) {
        if (["__proto__", "constructor", "prototype"].includes(key)) return fail();
        result[key] = visit(entry, depth + 1);
      }
      return result;
    }
    return fail();
  };
  const result = visit(value, 0);
  if (Buffer.byteLength(JSON.stringify(result)) > maxBytes) fail("input_too_large");
  return result;
}
export function object(value: unknown): JsonObject {
  const result = json(value);
  if (!result || typeof result !== "object" || Array.isArray(result)) return fail();
  return result;
}
export function exact(value: JsonObject, keys: readonly string[]) {
  if (Object.keys(value).some(key => !keys.includes(key))) fail();
}
export function id(value: unknown): string {
  if (typeof value !== "string" || !value.trim() || value !== value.trim() || value.length > 160 || value.includes("*") || /[\u0000-\u001f]/.test(value)) return fail();
  return value;
}
function ids(value: unknown, allowEmpty = false): string[] {
  if (!Array.isArray(value) || value.length > LIMITS.ids || (!allowEmpty && !value.length)) return fail();
  const values = value.map(id);
  if (new Set(values).size !== values.length) return fail();
  return values.sort();
}
export function timestamp(value: unknown): string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(value) || !Number.isFinite(Date.parse(value))) return fail();
  const result = new Date(value).toISOString();
  if (result.replace(".000Z", "Z") !== value.replace(".000Z", "Z")) return fail();
  return result;
}
export function scope(value: unknown): WorkScope {
  const raw = object(value); exact(raw, ["subjectIds", "projectIds", "from", "until"]);
  const result = { subjectIds: ids(raw.subjectIds), projectIds: ids(raw.projectIds, true), from: timestamp(raw.from), until: timestamp(raw.until) };
  if (result.from >= result.until) fail();
  return result;
}
export function hash(value: unknown): string {
  const stable = (item: Json): Json => Array.isArray(item) ? item.map(stable)
    : item && typeof item === "object" ? Object.fromEntries(Object.keys(item).sort().map(key => [key, stable(item[key]!)])) : item;
  return createHash("sha256").update(JSON.stringify(stable(json(value, 512_000)))).digest("hex");
}
export function snapshot(values: WorkFact[], selected: WorkScope, at: string): FactSnapshot {
  if (!Array.isArray(values) || values.length > LIMITS.facts) fail("invalid_facts");
  const seen = new Set<string>(), sources = new Set<string>();
  const facts = values.map(value => {
    const raw = object(value);
    exact(raw, ["id", "source", "sourceId", "revision", "occurredAt", "recordedAt", "subjectIds", "actorId", "projectId", "data"]);
    const fact: WorkFact = { id: id(raw.id), source: id(raw.source), sourceId: id(raw.sourceId), revision: id(raw.revision),
      occurredAt: timestamp(raw.occurredAt), recordedAt: timestamp(raw.recordedAt), subjectIds: ids(raw.subjectIds), data: object(raw.data),
      ...(raw.actorId !== undefined ? { actorId: id(raw.actorId) } : {}), ...(raw.projectId !== undefined ? { projectId: id(raw.projectId) } : {}) };
    const source = JSON.stringify([fact.source, fact.sourceId]);
    if (seen.has(fact.id) || sources.has(source)) fail("duplicate_fact");
    seen.add(fact.id); sources.add(source);
    if (fact.subjectIds.some(subject => !selected.subjectIds.includes(subject)) || (fact.projectId && !selected.projectIds.includes(fact.projectId))
      || fact.occurredAt < selected.from || fact.occurredAt >= selected.until) fail("fact_out_of_scope");
    return fact;
  }).sort((a, b) => a.id.localeCompare(b.id));
  const payload = { scope: structuredClone(selected), facts, capturedAt: timestamp(at) };
  json(payload, LIMITS.snapshotBytes);
  return { ...payload, hash: hash(payload) };
}
export function artifact(value: unknown, facts: FactSnapshot, parseContent: (value: unknown) => JsonObject): WorkArtifact {
  const raw = object(value); exact(raw, ["content", "evidenceIds", "actions"]);
  const evidenceIds = ids(raw.evidenceIds, true);
  if (evidenceIds.some(key => !facts.facts.some(fact => fact.id === key))) fail("invalid_evidence");
  if (!Array.isArray(raw.actions) || raw.actions.length > LIMITS.actions) fail("invalid_actions");
  const actions = raw.actions.map(value => {
    const action = object(value); exact(action, ["tool", "version", "targetId", "expectedRevision", "arguments"]);
    return { tool: id(action.tool), version: id(action.version), targetId: id(action.targetId), expectedRevision: id(action.expectedRevision), arguments: object(action.arguments) };
  });
  const content = object(parseContent(raw.content));
  return { content, evidenceIds, actions, hash: hash({ content, evidenceIds, actions, snapshotHash: facts.hash }) };
}
