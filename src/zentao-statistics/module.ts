import type { Config } from "../config.js";
import type { RelayModule } from "../core/module.js";
import { exactPath } from "../core/http-routes.js";
import { InMemoryStatisticsRepository, type StatisticsRepository } from "./repository.js";
import { ZentaoStatisticsService } from "./service.js";
import { ZENTAO_STATISTICS_SCHEDULE, startStatisticsScheduler, type StatisticsScheduler } from "./scheduler.js";

export function createZentaoStatisticsModule(config: Config,
  repository: StatisticsRepository = new InMemoryStatisticsRepository(), startScheduler = startStatisticsScheduler): RelayModule {
  const lifetime = new AbortController();
  const previews = new Set<Promise<unknown>>();
  const service = config.zentaoStatistics ? new ZentaoStatisticsService(config.zentaoStatistics, repository,
    (input, init) => fetch(input, { ...init, signal: AbortSignal.any([lifetime.signal, ...(init?.signal ? [init.signal] : [])]) })) : undefined;
  let scheduler: StatisticsScheduler | undefined;
  const status = async () => {
    const schedulerStatus = await scheduler?.status() ?? { state: "disabled" };
    return { configured: Boolean(service), enabled: config.zentaoStatistics?.enabled ?? false,
      running: schedulerStatus.state === "running", scheduler: schedulerStatus, schedule: ZENTAO_STATISTICS_SCHEDULE,
      groups: config.zentaoStatistics?.groups ?? [], latest: await service?.latest() };
  };
  const preview = async () => {
    if (!service) throw new Error("ZenTao statistics are not configured");
    const pending = service.preview();
    previews.add(pending);
    try { return { payload: await pending, submitsToConnector: false, savesSnapshot: false }; }
    finally { previews.delete(pending); }
  };
  return {
    name: "zentao-statistics",
    initialize() {
      if (config.zentaoStatistics?.enabled && service) scheduler = startScheduler(config.notificationQueue, time => service.process(time));
    },
    register({ http, capabilities }) {
      const cleanup = [
        capabilities.register({ name: "zentao-statistics.status", description: "Read the daily statistics schedule and last connector receipt.",
          access: "read", inputSchema: { type: "object", additionalProperties: false }, execute: status }),
        capabilities.register({ name: "zentao-statistics.preview", description: "Collect statistics without submitting or saving.",
          access: "read", inputSchema: { type: "object", additionalProperties: false }, execute: preview }),
        http.register({ id: "zentao-statistics.status", method: "GET", match: exactPath("/api/v1/zentao-statistics/status"),
          handle: async () => ({ status: 200, body: await status() }) }),
        http.register({ id: "zentao-statistics.preview", method: "GET", match: exactPath("/api/v1/zentao-statistics/preview"),
          handle: async () => {
            if (!service) return { status: 503, body: { error: "ZenTao statistics are not configured" } };
            try { return { status: 200, body: await preview() }; }
            catch { return { status: 502, body: { error: "ZenTao statistics collection unavailable" } }; }
          } }),
      ];
      return async () => {
        lifetime.abort();
        await scheduler?.close();
        await Promise.allSettled(previews);
        for (const dispose of cleanup.reverse()) dispose();
      };
    },
  };
}
