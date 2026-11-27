import type { ProjectBusiness } from "../../src/release-testing/project-business.js";

/** Shared selection contract for the header, project picker and task list. */
export type WorkspaceScope =
  | { readonly kind: "all" }
  | { readonly kind: "business"; readonly business: ProjectBusiness }
  | { readonly kind: "project"; readonly projectId: string };

export const ALL_WORKSPACE: WorkspaceScope = { kind: "all" };
