export interface PublicationReviewConfig {
  atUserId: string;
}

export function loadPublicationReviewConfig(): PublicationReviewConfig | undefined {
  const atUserId = process.env.PUBLICATION_REVIEW_AT_USER_ID?.trim();
  if (!atUserId) return undefined;
  if (!/^[A-Za-z0-9_.-]{1,128}$/.test(atUserId)) {
    throw new Error("PUBLICATION_REVIEW_AT_USER_ID must contain one DingTalk userId");
  }
  return { atUserId };
}
