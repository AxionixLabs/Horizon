import type { PublicationGroup } from "../events/publication-project.js";

export interface PublicationReviewConfig {
  atUserId: string;
  ai?: { token: string; repository: string };
  groups?: Partial<Record<"app" | "ai", { token: string; repository: string; atUserId?: string }>>;
}

export function publicationReviewer(config: PublicationReviewConfig, group?: PublicationGroup): string | undefined {
  return group === "app" || group === "ai" ? config.groups?.[group]?.atUserId : config.atUserId || undefined;
}

export function loadPublicationReviewConfig(): PublicationReviewConfig | undefined {
  const atUserId = process.env.PUBLICATION_REVIEW_AT_USER_ID?.trim();
  const groups: NonNullable<PublicationReviewConfig["groups"]> = {};
  for (const group of ["app", "ai"] as const) {
    const prefix = `PUBLICATION_REVIEW_${group.toUpperCase()}_`;
    const token = process.env[prefix + "DELIVERY_TOKEN"]?.trim();
    const repository = process.env[prefix + "DELIVERY_REPOSITORY"]?.trim();
    const reviewer = process.env[prefix + "AT_USER_ID"]?.trim();
    if (!token && !repository && !reviewer) continue;
    if (!token || token.length < 32 || /\s/.test(token) || !repository || !/^[\w.-]+(?:\/[\w.-]+)+$/.test(repository)
      || (reviewer && !/^[A-Za-z0-9_.-]{1,128}$/.test(reviewer))) throw new Error(`${prefix} requires a scoped delivery token, repository and optional reviewer`);
    groups[group] = { token, repository, ...(reviewer ? { atUserId: reviewer } : {}) };
  }
  if (!atUserId && !Object.keys(groups).length) return undefined;
  if (atUserId && !/^[A-Za-z0-9_.-]{1,128}$/.test(atUserId)) {
    throw new Error("PUBLICATION_REVIEW_AT_USER_ID must contain one DingTalk userId");
  }
  const token = process.env.PUBLICATION_REVIEW_AI_TOKEN?.trim();
  const repository = process.env.PUBLICATION_REVIEW_AI_REPOSITORY?.trim();
  const result: PublicationReviewConfig = { atUserId: atUserId ?? "", ...(Object.keys(groups).length ? { groups } : {}) };
  if (token || repository) {
    if (!token || token.length < 32 || /\s/.test(token) || !repository || !/^[\w.-]+(?:\/[\w.-]+)+$/.test(repository)) {
      throw new Error("Publication AI review requires a token of at least 32 characters and a repository path");
    }
    result.ai = { token, repository };
  }
  const scopes = [...Object.values(groups), ...(result.ai ? [result.ai] : [])];
  if (new Set(scopes.map(scope => scope.token)).size !== scopes.length || new Set(scopes.map(scope => scope.repository)).size !== scopes.length) {
    throw new Error("Publication review scopes require distinct tokens and repositories");
  }
  return result;
}
