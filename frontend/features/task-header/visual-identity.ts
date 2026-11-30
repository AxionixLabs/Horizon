import type { HeaderVisualIdentity } from "./contracts.js";

/** Stable across renames, ordering, business moves, logo changes and reloads.
 * Version 1 hashes every UTF-16 code unit; do not change its algorithm in place.
 * This seed selects visual variations, never authorizes actions or identifies records.
 */
export function createHeaderVisualIdentity(projectId: string): HeaderVisualIdentity {
  let hash = 2166136261;
  for (let index = 0; index < projectId.length; index++) {
    hash = Math.imul(hash ^ projectId.charCodeAt(index), 16777619);
  }
  return { version: 1, seed: hash >>> 0 };
}
