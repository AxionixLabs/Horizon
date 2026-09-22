import type { NotificationRule } from "../notifications/types.js";
import type { PublicationReviewPayload } from "./event.js";
import { formatPublicationReview } from "./formatter.js";

export function publicationNotificationRules(atUserId?: string): NotificationRule[] {
  return atUserId ? [{ id: "publication-review-mention", name: "文档审核及结果通知", eventTypes: ["publication_review"],
    sources: ["api"], channels: ["dingtalk"], dedupWindowMs: 30 * 24 * 60 * 60 * 1000,
    render: event => formatPublicationReview(event.payload as PublicationReviewPayload, atUserId) }] : [];
}
