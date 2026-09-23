import { timingSafeEqual } from "node:crypto";
import type { Config } from "../config.js";
import type { AiTextResult } from "../ai/types.js";
import { exactPath } from "../core/http-routes.js";
import type { RelayModule } from "../core/module.js";
import { InvalidPublicationReviewError, normalizePublicationReview } from "./event.js";
import { formatPublicationReview } from "./formatter.js";
import { assessPublication, InvalidAssessmentError, parseAssessment } from "./assessment.js";
import { reviewDelivery } from "./delivery.js";
import { matchesSecret } from "../security/http.js";

export function createPublicationReviewModule(config: Config): RelayModule {
  return {
    name: "publication-review",
    register({ events, http, capabilities }) {
      const abort = new AbortController();
      const cleanups = [http.register({
        id: "publication-reviews.status", method: "GET", match: exactPath("/api/v1/publication-reviews/status"),
        handle: () => ({ status: 200, body: {
          enabled: Boolean(config.publicationReview), channel: "dingtalk", atUserId: config.publicationReview?.atUserId ?? null,
          ...(config.publicationReview?.ai ? { aiReviewEnabled: Boolean(config.ai?.enabled), deletionApproval: "human" } : {}),
        } }),
      })];
      cleanups.push(http.register({
        id: "publication-reviews.delivery", method: "POST", match: exactPath("/api/v1/publication-reviews/delivery"),
        async handle(request) {
          const settings = config.publicationReview?.ai;
          if (!settings || !matchesSecret(request.headers.authorization, `Bearer ${settings.token}`)) {
            return { status: 401, body: { error: "Unauthorized" } };
          }
          const value = request.body as { repository?: unknown; requestId?: unknown; cancel?: unknown } | null;
          if (!value || typeof value !== "object" || value.repository !== settings.repository
            || typeof value.requestId !== "string" || !/^[a-f0-9]{32}$/.test(value.requestId)
            || (value.cancel !== undefined && typeof value.cancel !== "boolean")) {
            return { status: 400, body: { error: "Invalid review identity" } };
          }
          try { return { status: 200, body: await reviewDelivery(capabilities, settings.repository, value.requestId, value.cancel === true) }; }
          catch { return { status: 503, body: { error: "Review delivery status unavailable" } }; }
        },
      }));
      cleanups.push(http.register({
        id: "publication-reviews.assess", method: "POST", match: exactPath("/api/v1/publication-reviews/assess"),
        async handle(request) {
          const settings = config.publicationReview?.ai;
          const header = request.headers.authorization;
          const expected = Buffer.from(`Bearer ${settings?.token ?? ""}`);
          const actual = Buffer.from(typeof header === "string" ? header : "");
          if (!settings || actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
            return { status: 401, body: { error: "Unauthorized" } };
          }
          if (!config.ai?.enabled) return { status: 503, body: { error: "AI review unavailable" } };
          let input;
          try { input = parseAssessment(request.body, settings.repository); }
          catch (error) {
            if (error instanceof InvalidAssessmentError) return { status: 400, body: { error: "Invalid review evidence" } };
            throw error;
          }
          try {
            const result = await assessPublication(input, async value =>
              await capabilities.invoke("ai.text.generate", value, { signal: abort.signal }) as AiTextResult, config.ai.maxOutputTokens);
            return { status: 200, body: result };
          } catch { return { status: 503, body: { error: "AI review unavailable; manual review required" } }; }
        },
      }));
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
                formatPublicationReview(event.payload, config.publicationReview.atUserId),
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
      return () => { abort.abort(); for (const cleanup of cleanups) cleanup(); };
    },
  };
}
