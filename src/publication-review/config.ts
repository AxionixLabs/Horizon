export interface PublicationReviewConfig {
  atUserId: string;
  ai?: { token: string; repository: string };
}

export function loadPublicationReviewConfig(): PublicationReviewConfig | undefined {
  const atUserId = process.env.PUBLICATION_REVIEW_AT_USER_ID?.trim();
  if (!atUserId) return undefined;
  if (!/^[A-Za-z0-9_.-]{1,128}$/.test(atUserId)) {
    throw new Error("PUBLICATION_REVIEW_AT_USER_ID must contain one DingTalk userId");
  }
  const token = process.env.PUBLICATION_REVIEW_AI_TOKEN?.trim();
  const repository = process.env.PUBLICATION_REVIEW_AI_REPOSITORY?.trim();
  if (token || repository) {
    if (!token || token.length < 32 || /\s/.test(token) || !repository || !/^[\w.-]+(?:\/[\w.-]+)+$/.test(repository)) {
      throw new Error("Publication AI review requires a token of at least 32 characters and a repository path");
    }
    return { atUserId, ai: { token, repository } };
  }
  return { atUserId };
}
