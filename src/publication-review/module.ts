import type { Config } from "../config.js";
import type { AiTextResult } from "../ai/types.js";
import { exactPath } from "../core/http-routes.js";
import type { RelayModule } from "../core/module.js";
import { InvalidPublicationReviewError, normalizePublicationReview } from "./event.js";
import { formatPublicationReview } from "./formatter.js";
import { assessPublication, InvalidAssessmentError, parseAssessment } from "./assessment.js";
import { reviewDelivery } from "./delivery.js";
import { matchesSecret } from "../security/http.js";
import { publicationReviewer } from "./config.js";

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
          ...(config.publicationReview?.groups ? { groups: Object.entries(config.publicationReview.groups).map(([group, settings]) => ({
            group, repository: settings.repository, atUserId: settings.atUserId ?? null, channel: "dingtalk", deliveryConfigured: true,
            aiReviewConfigured: Boolean(settings.assessmentToken), aiReviewEnabled: Boolean(settings.assessmentToken && config.ai?.enabled), deletionApproval: "human",
          })) } : {}),
        } }),
      })];
      cleanups.push(http.register({
        id: "publication-reviews.delivery", method: "POST", match: exactPath("/api/v1/publication-reviews/delivery"),
        async handle(request) {
          const scopes = [config.publicationReview?.ai, ...Object.values(config.publicationReview?.groups ?? {})];
          const settings = scopes.find(scope => scope && matchesSecret(request.headers.authorization, `Bearer ${scope.token}`));
          if (!settings) {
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
          const scopes = [config.publicationReview?.ai, ...Object.values(config.publicationReview?.groups ?? {})
            .flatMap(scope => scope.assessmentToken ? [{ token: scope.assessmentToken, repository: scope.repository }] : [])];
          const settings = scopes.find(scope => scope && matchesSecret(request.headers.authorization, `Bearer ${scope.token}`));
          if (!settings) {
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
              if (event.payload.group === "app" || event.payload.group === "ai") {
                const scope = config.publicationReview.groups?.[event.payload.group];
                if (!scope) return { status: 503, body: { error: "请先配置本项目审核通知的投递查询范围。" } };
                if (scope.repository !== event.repository) return { status: 400, body: { error: "审核项目与仓库范围不匹配。" } };
              }
              if (preview) return { status: 200, body: { preview: true, channel: "dingtalk", messages: [
                formatPublicationReview(event.payload, publicationReviewer(config.publicationReview, event.payload.group)),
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
