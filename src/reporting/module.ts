import type { Config } from "../config.js";
import type { RelayModule } from "../core/module.js";
import { exactPath } from "../core/http-routes.js";
import { shanghaiDateTime } from "./calendar.js";
import { CalendarProvider } from "./calendar-provider.js";
import { formatQaDigest } from "./digest.js";
import { QaReportService, processQaReport } from "./service.js";
import { QA_REPORT_SCHEDULE, startQaReportScheduler, type QaReportScheduler } from "./scheduler.js";
import { AiSummaryGenerator } from "../ai/summary.js";
import type { AiTextResult } from "../ai/types.js";
import { summarizeQaDigest } from "./insights.js";

export function createQaReportModule(config: Config, startScheduler = startQaReportScheduler): RelayModule {
  const abort = new AbortController();
  let summaries: AiSummaryGenerator;
  const previews = new Set<Promise<unknown>>();
  const service = config.qaReport ? new QaReportService(config.qaReport, undefined, undefined,
    digest => summarizeQaDigest(digest, summaries, abort.signal)) : undefined;
  const calendar = new CalendarProvider({ file: config.qaReport?.calendarFile, cacheDir: config.qaReport?.calendarCacheDir });
  let scheduler: QaReportScheduler | undefined;
  const status = async () => {
    const scheduling = await scheduler?.status() ?? { state: "disabled" };
    return { configured: Boolean(service), enabled: config.qaReport?.enabled ?? false,
      running: scheduling.state === "running", scheduler: scheduling,
      channel: "dingtalk-astra-qa-app", schedule: QA_REPORT_SCHEDULE,
      products: config.qaReport?.products ?? [], calendar: calendar.status(), aiSummaryEnabled: summaries.enabled("qaDigest") };
  };
  const preview = async (includeAi = false) => {
    if (!service) throw new Error("Configure ZenTao credentials and ZENTAO_PRODUCTS to preview QA reports");
    const pending = service.collect(includeAi);
    previews.add(pending);
    try {
      const digest = await pending;
      return { digest, message: formatQaDigest(digest), sendsMessage: false };
    } finally { previews.delete(pending); }
  };
  return {
    name: "qa-reports",
    initialize({ events }) {
      if (!service || !config.qaReport?.enabled) return;
      // Neither an external calendar fetch nor Redis readiness is an HTTP startup dependency.
      void calendar.forYear(Number(shanghaiDateTime(new Date()).slice(0, 4))).catch((error: unknown) => {
        console.error(JSON.stringify({ event: "qa-report.calendar.unavailable", error: error instanceof Error ? error.message : "Calendar unavailable" }));
      });
      scheduler = startScheduler(config.notificationQueue,
        (job) => processQaReport(job, service, calendar, (event) => events.publish(event)));
    },
    register({ http, capabilities }) {
      summaries = new AiSummaryGenerator(config.ai, async (input, signal) =>
        await capabilities.invoke("ai.text.generate", input, { signal }) as AiTextResult);
      const cleanup = [
        capabilities.register({ name: "reports.qa.status", description: "Read the App QA report schedule and configured scope.",
          access: "read", inputSchema: { type: "object", additionalProperties: false }, execute: status }),
        capabilities.register({ name: "reports.qa.preview", description: "Query ZenTao and preview the App QA digest without sending it.",
          access: "read", inputSchema: { type: "object", additionalProperties: false }, execute: () => preview() }),
        capabilities.register({ name: "reports.qa.preview-ai", description: "Preview the QA digest with optional AI analysis; may incur model charges, never sends.",
          access: "action", inputSchema: { type: "object", additionalProperties: false }, execute: () => preview(true) }),
        http.register({ id: "reports.qa.status", method: "GET", match: exactPath("/api/v1/reports/qa/status"),
          handle: async () => ({ status: 200, body: await status() }) }),
        http.register({ id: "reports.qa.preview", method: "GET", match: exactPath("/api/v1/reports/qa/preview"),
          async handle() {
            try { return { status: 200, body: await preview() }; }
            catch (error) { return { status: service ? 502 : 503,
              body: { error: error instanceof Error ? error.message : "QA report preview failed" } }; }
          } }),
        http.register({ id: "reports.qa.preview-ai", method: "POST", match: exactPath("/api/v1/reports/qa/preview-ai"),
          async handle() {
            try { return { status: 200, body: await preview(true) }; }
            catch { return { status: service ? 502 : 503, body: { error: "QA report preview unavailable" } }; }
          } }),
      ];
      return async () => {
        abort.abort();
        try { await scheduler?.close(); await Promise.allSettled(previews); }
        finally { await calendar.close(); for (const unregister of cleanup) unregister(); }
      };
    },
  };
}
