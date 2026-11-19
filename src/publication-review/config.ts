export interface PublicationReviewConfig {
  ai?: { token: string; repository: string };
  groups?: Partial<Record<"app" | "ai", { token: string; repository: string; assessmentToken?: string }>>;
}

export function loadPublicationReviewConfig(): PublicationReviewConfig | undefined {
  const groups: NonNullable<PublicationReviewConfig["groups"]> = {};
  for (const group of ["app", "ai"] as const) {
    const prefix = `PUBLICATION_REVIEW_${group.toUpperCase()}_`;
    const token = process.env[prefix + "DELIVERY_TOKEN"]?.trim();
    const repository = process.env[prefix + "DELIVERY_REPOSITORY"]?.trim();
    const assessmentToken = process.env[prefix + "ASSESSMENT_TOKEN"]?.trim();
    if (!token && !repository && !assessmentToken) continue;
    if (!token || token.length < 32 || /\s/.test(token) || !repository || !/^[\w.-]+(?:\/[\w.-]+)+$/.test(repository)) {
      throw new Error(`${prefix} requires a scoped delivery token and repository`);
    }
    if (assessmentToken && (assessmentToken.length < 32 || /\s/.test(assessmentToken))) {
      throw new Error(`${prefix}ASSESSMENT_TOKEN must contain at least 32 characters without whitespace`);
    }
    groups[group] = { token, repository, ...(assessmentToken ? { assessmentToken } : {}) };
  }
  const token = process.env.PUBLICATION_REVIEW_AI_TOKEN?.trim();
  const repository = process.env.PUBLICATION_REVIEW_AI_REPOSITORY?.trim();
  const result: PublicationReviewConfig = { ...(Object.keys(groups).length ? { groups } : {}) };
  if (token || repository) {
    if (!token || token.length < 32 || /\s/.test(token) || !repository || !/^[\w.-]+(?:\/[\w.-]+)+$/.test(repository)) {
      throw new Error("Publication AI review requires a token of at least 32 characters and a repository path");
    }
    result.ai = { token, repository };
  }
  if (!result.ai && !result.groups) return undefined;
  const scopes = [...Object.values(groups), ...(result.ai ? [result.ai] : [])];
  const tokens = [...scopes.map(scope => scope.token), ...Object.values(groups).flatMap(scope => scope.assessmentToken ? [scope.assessmentToken] : [])];
  if (new Set(tokens).size !== tokens.length || new Set(scopes.map(scope => scope.repository)).size !== scopes.length) {
    throw new Error("Publication review scopes require distinct tokens and repositories");
  }
  return result;
}
