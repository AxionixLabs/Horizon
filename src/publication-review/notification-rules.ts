import type { NotificationRule } from "../notifications/types.js";
import type { PublicationReviewPayload } from "./event.js";
import { formatPublicationReview } from "./formatter.js";
import { publicationReviewer, type PublicationReviewConfig } from "./config.js";

export function publicationNotificationRules(config?: PublicationReviewConfig): NotificationRule[] {
  return config ? [{ id: "publication-review-mention", name: "文档审核及结果通知", eventTypes: ["publication_review"],
    sources: ["api"], channels: ["dingtalk"], dedupWindowMs: 30 * 24 * 60 * 60 * 1000,
    render: event => {
      const data = event.payload as PublicationReviewPayload;
      return formatPublicationReview(data, publicationReviewer(config, data.group));
    } }] : [];
}
