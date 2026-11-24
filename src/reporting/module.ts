import type { Config } from "../config.js";
import type { RelayModule } from "../core/module.js";
import { exactPath } from "../core/http-routes.js";
import { shanghaiDateTime } from "../integrations/work-calendar.js";
import { CalendarProvider } from "./calendar-provider.js";
import { formatQaDigest } from "./formatter.js";
import { QaReportService, processQaReport } from "./service.js";
import { QA_REPORT_SCHEDULE, startQaReportScheduler, type QaReportScheduler } from "./scheduler.js";
import { AiSummaryGenerator } from "../ai/summary.js";
import type { AiTextResult } from "../ai/types.js";
import { summarizeQaDigest } from "./insights.js";
import { InMemoryQaReportRepository, type QaReportRepository } from "./repository.js";
import { compareSnapshots, previousDate, type QaProfile } from "./snapshot.js";
import { renderQaPage } from "./page.js";
import type { QaHistory } from "./history.js";
import { readRecentQaReport } from "./recent.js";

function profile(value: unknown): QaProfile {
  if (value === undefined || value === null || value === "app") return "app";
  if (value === "web") return "web";
  throw new Error("profile must be app or web");
}
function date(value: string | null): string | undefined {
  if (!value) return undefined;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(Date.parse(value))
    || new Date(value).toISOString().slice(0, 10) !== value) throw new Error("Invalid report date");
  return value;
}

export function createQaReportModule(config: Config, startScheduler = startQaReportScheduler,
  repository: QaReportRepository = new InMemoryQaReportRepository(), now: () => Date = () => new Date()): RelayModule {
  const abort = new AbortController();
  let summaries: AiSummaryGenerator;
  const previews = new Set<Promise<unknown>>();
  const services = new Map<QaProfile, QaReportService>();
  for (const [id, settings] of [["app", config.qaReport], ["web", config.webQaReport]] as const) {
    if (settings) services.set(id, new QaReportService({ ...settings, profile: id }, undefined, undefined,
      digest => summarizeQaDigest(digest, summaries, abort.signal), repository));
  }
  const calendarSettings = config.qaReport ?? config.webQaReport;
  const calendar = new CalendarProvider({ file: calendarSettings?.calendarFile, cacheDir: calendarSettings?.calendarCacheDir });
  const schedulers = new Map<QaProfile, QaReportScheduler>();
  const status = async () => {
    const profiles = await Promise.all((["app", "web"] as const).map(async id => {
      const service = services.get(id);
      const scheduler = await schedulers.get(id)?.status() ?? { state: "disabled" };
      return { profile: id, configured: Boolean(service), enabled: service?.config.enabled ?? false,
        running: scheduler.state === "running", scheduler, channel: `dingtalk-astra-qa-${id}`,
        products: service?.config.products ?? [], scope: service?.scope };
    }));
    return { ...profiles[0], profiles, schedule: QA_REPORT_SCHEDULE, calendar: calendar.status(),
      snapshots: "daily", sends: "workdays", retentionDays: 90, aiSummaryEnabled: summaries.enabled("qaDigest") };
  };
  const preview = async (id: QaProfile, includeAi = false) => {
    const service = services.get(id);
    if (!service) throw new Error("Configure ZenTao credentials and products to preview QA reports");
    const pending = service.collect(includeAi);
    previews.add(pending);
    try {
      const digest = await pending;
      return { digest, message: formatQaDigest(digest), sendsMessage: false, savesSnapshot: false };
    } finally { previews.delete(pending); }
  };
  const history = async (url: URL): Promise<QaHistory | undefined> => {
    const id = profile(url.searchParams.get("profile"));
    const service = services.get(id);
    if (!service) return undefined;
    const scope = url.searchParams.get("scope") ?? service.scope;
    if (!/^[a-f0-9]{24}$/.test(scope)) throw new Error("Invalid report scope");
    const items = await repository.list(scope);
    const selected = date(url.searchParams.get("date")) ?? items[0]?.date;
    const comparisonDate = date(url.searchParams.get("compare")) ?? (selected ? previousDate(selected) : undefined);
    if (selected && comparisonDate && comparisonDate >= selected) throw new Error("Comparison date must precede report date");
    const snapshot = selected ? await repository.get(scope, selected) : undefined;
    if (selected && (!snapshot || snapshot.profile !== id)) return undefined;
    const before = comparisonDate ? await repository.get(scope, comparisonDate) : undefined;
    return { profile: id, scope, history: items, snapshot, baseline: await repository.baseline(scope), comparisonDate,
      comparison: snapshot && before ? compareSnapshots(snapshot, before, service.config.baseUrl) : undefined,
      baseUrl: service.config.baseUrl };
  };
  const recent = async (url: URL) => {
    const id = profile(url.searchParams.get("profile")), service = services.get(id);
    if (!service) return undefined;
    const scope = url.searchParams.get("scope") ?? service.scope;
    if (!/^[a-f0-9]{24}$/.test(scope)) throw new Error("Invalid report scope");
    return readRecentQaReport(repository, { profile: id, scope, baseUrl: service.config.baseUrl, date: date(url.searchParams.get("date")) }, now());
  };
  return {
    name: "qa-reports",
    initialize({ events }) {
      if (![...services.values()].some(service => service.config.enabled)) return;
      void calendar.forYear(Number(shanghaiDateTime(new Date()).slice(0, 4))).catch(() => {
        console.error(JSON.stringify({ event: "qa-report.calendar.unavailable", error: "Work calendar unavailable" }));
      });
      for (const [id, service] of services) if (service.config.enabled) {
        schedulers.set(id, startScheduler(config.notificationQueue,
          job => processQaReport(job, service, calendar, event => events.publish(event)), undefined, undefined, id));
      }
    },
    register({ http, capabilities }) {
      summaries = new AiSummaryGenerator(config.ai, async (input, signal) =>
        await capabilities.invoke("ai.text.generate", input, { signal }) as AiTextResult);
      const inputSchema = { type: "object", properties: { profile: { enum: ["app", "web"] } }, additionalProperties: false };
      const selectedProfile = (input: unknown) => profile(input && typeof input === "object" && "profile" in input ? input.profile : undefined);
      const cleanup = [
        capabilities.register({ name: "reports.qa.status", description: "Read App/Web QA schedules and configured scopes.",
          access: "read", inputSchema: { type: "object", additionalProperties: false }, execute: status }),
        capabilities.register({ name: "reports.qa.preview", description: "Preview a QA digest without sending or saving a baseline.",
          access: "read", inputSchema, execute: input => preview(selectedProfile(input)) }),
        capabilities.register({ name: "reports.qa.preview-ai", description: "Preview optional QA AI analysis; may incur model charges, never saves or sends.",
          access: "action", inputSchema, execute: input => preview(selectedProfile(input), true) }),
        http.register({ id: "reports.qa.status", method: "GET", access: "authenticated", requiredPermissions: ["report:read"], match: exactPath("/api/v1/reports/qa/status"),
          handle: async () => ({ status: 200, body: await status() }) }),
        ...([false, true] as const).map(includeAi => http.register({ id: `reports.qa.preview${includeAi ? "-ai" : ""}`,
          ...(includeAi ? { access: "admin" as const } : { access: "authenticated" as const, requiredPermissions: ["report:read"] }),
          method: includeAi ? "POST" : "GET", match: exactPath(`/api/v1/reports/qa/preview${includeAi ? "-ai" : ""}`),
          async handle(request) {
            let id: QaProfile;
            try { id = profile(request.url.searchParams.get("profile")); }
            catch { return { status: 400, body: { error: "profile must be app or web" } }; }
            try { return { status: 200, body: await preview(id, includeAi) }; }
            catch { return { status: services.has(id) ? 502 : 503, body: { error: "QA report preview unavailable" } }; }
          } })),
        ...(["history", "recent", "page"] as const).map(kind => http.register({ id: `reports.qa.${kind}`, method: "GET", access: "authenticated", requiredPermissions: ["report:read"],
          match: exactPath(kind === "page" ? "/reports/qa" : `/api/v1/reports/qa/${kind}`),
          async handle(request) {
            try {
              if (kind === "history") {
                const view = await history(request.url);
                return view ? { status: 200, body: view } : { status: 404, body: { error: "QA report not found" } };
              }
              const view = await recent(request.url);
              if (!view) return { status: 404, body: { error: "QA report not found" } };
              return kind === "page" ? { status: 200, contentType: "text/html" as const, body: renderQaPage(view, request.url.searchParams.get("all") === "1") }
                : { status: 200, body: view };
            } catch (error) {
              const validation = error instanceof Error && /^(Invalid report|profile must|Comparison date)/.test(error.message);
              return { status: validation ? 400 : 503, body: { error: validation ? error.message : "QA history unavailable" } };
            }
          } })),
      ];
      return async () => {
        abort.abort();
        try { await Promise.all([...schedulers.values()].map(scheduler => scheduler.close())); await Promise.allSettled(previews); }
        finally { await calendar.close(); for (const unregister of cleanup) unregister(); }
      };
    },
  };
}
