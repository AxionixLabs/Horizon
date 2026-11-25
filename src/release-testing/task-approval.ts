import { createHash } from "node:crypto";
import type { ReleaseCandidate } from "./types.js";

function stable(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  return `{${Object.entries(value).sort(([left], [right]) => left.localeCompare(right)).map(([key, item]) => `${JSON.stringify(key)}:${stable(item)}`).join(",")}}`;
}

function fingerprint(value: unknown): string {
  const normalized: unknown = JSON.parse(JSON.stringify(value, (key, item: unknown) => {
    if (key === "updatedAt") return undefined;
    if ((key === "linkedTargets" || key === "linkedApps") && Array.isArray(item)) return [...item].sort();
    return item;
  }));
  return createHash("sha256").update(stable(normalized), "utf8").digest("hex");
}

/** Ordering and write timestamps do not change the facts an approver reviewed. */
export function taskSnapshotFingerprint(candidate: ReleaseCandidate): string {
  const { sortOrder: _order, ...snapshot } = candidate;
  // Overview checkpoints are a projection of the earliest platform. Switching
  // display order must not change the facts frozen from every platform below.
  const derived = new Set(["currentProgress", "releaseState", "progressStatus", "progressPercent", "checkpoints", "blockers", "coverage"]);
  return fingerprint(Object.fromEntries(Object.entries(snapshot).filter(([key]) => !derived.has(key))));
}

/** Content edits invalidate pending release approval; ordinary progress updates do not rewind other platforms. */
export function taskContentFingerprint(candidate: ReleaseCandidate): string {
  const workflow = new Set(["sortOrder", "updatedAt", "currentProgress", "releaseState", "progressStatus", "progressPercent", "checkpoints", "blockers", "evidenceCount", "coverage", "targetProgress"]);
  return fingerprint(Object.fromEntries(Object.entries(candidate).filter(([key]) => !workflow.has(key))));
}
