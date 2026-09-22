import type { Config } from "../config.js";
import { exactPath } from "../core/http-routes.js";
import type { RelayModule } from "../core/module.js";
import { InvalidPublicationReviewError, normalizePublicationReview } from "./event.js";
import { formatPublicationReviewCard, formatPublicationReviewMention } from "./formatter.js";

export function createPublicationReviewModule(config: Config): RelayModule {
  return {
    name: "publication-review",
    register({ events, http }) {
      const cleanups = [http.register({
        id: "publication-reviews.status", method: "GET", match: exactPath("/api/v1/publication-reviews/status"),
        handle: () => ({ status: 200, body: {
          enabled: Boolean(config.publicationReview), channel: "dingtalk", atUserId: config.publicationReview?.atUserId ?? null,
        } }),
      })];
      for (const preview of [false, true]) {
        cleanups.push(http.register({
          id: preview ? "publication-reviews.preview" : "publication-reviews.ingest", method: "POST",
          match: exactPath(`/api/v1/publication-reviews${preview ? "/preview" : ""}`),
          async handle(request) {
            if (!config.publicationReview) {
              return { status: 503, body: { error: "请先配置 PUBLICATION_REVIEW_AT_USER_ID。" } };
            }
            try {
              const event = normalizePublicationReview(request.body);
              if (preview) return { status: 200, body: { preview: true, channel: "dingtalk", messages: [
                formatPublicationReviewMention(event.payload, config.publicationReview.atUserId),
                formatPublicationReviewCard(event.payload),
              ] } };
              await events.publish(event);
              const queued = config.notificationQueue.driver === "redis";
              return { status: queued ? 202 : 200, body: { success: true, queued, eventId: event.id, type: event.type } };
            } catch (error) {
              if (error instanceof InvalidPublicationReviewError) return { status: 400, body: { error: error.message } };
              return { status: 503, body: { error: "审核通知暂未受理，请稍后重试。" } };
            }
          },
        }));
      }
      return () => { for (const cleanup of cleanups) cleanup(); };
    },
  };
}
