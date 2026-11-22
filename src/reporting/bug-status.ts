import type { ZentaoBug } from "./zentao.js";

/** Shared by frozen report rendering and snapshot comparison; no runtime I/O. */
export function category(bug: ZentaoBug): "active" | "regression" | "postponed" | "other" | "closed" {
  if (bug.status === "closed") return "closed";
  if (bug.status === "active") return "active";
  if (bug.resolution === "fixed") return "regression";
  return bug.resolution === "postponed" ? "postponed" : "other";
}
