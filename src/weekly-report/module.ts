import { exactPath } from "../core/http-routes.js";
import { shanghaiDateTime } from "../integrations/work-calendar.js";
import type { RelayModule } from "../core/module.js";
import type { Config } from "../config.js";
import { InMemoryWeeklyReportRepository, type WeeklyReportRepository } from "./repository.js";
import { WeeklyReportService } from "./service.js";
import { McpQueryError } from "../integrations/dingtalk-table-mcp.js";
import { startWeeklyReportScheduler, WEEKLY_REPORT_SCHEDULE, type WeeklyReportJob, type WeeklyReportScheduler } from "./scheduler.js";
import { DingTalkQrLoginService } from "../dingtalk-mcp/qr.js";
import { DingTalkMcpSessionError } from "../dingtalk-mcp/session.js";
import type { WeeklyReportConnection, WeeklyReportMcpFailureEventPayload, WeeklyReportMcpStage } from "./types.js";

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("request body must be an object");
  return value as Record<string, unknown>;
}

function header(request: { headers: Readonly<Record<string, string | string[] | undefined>> }, name: string): string | undefined {
  const value = request.headers[name] ?? request.headers[name.toLowerCase()];
  return typeof value === "string" ? value : undefined;
}

function sameOrigin(request: { url: URL; headers: Readonly<Record<string, string | string[] | undefined>> }): boolean {
  const origin = header(request, "origin");
  if (!origin) return true;
  try {
    const parsed = new URL(origin);
    const host = header(request, "host");
    return !host || parsed.host.toLowerCase() === host.toLowerCase();
  } catch { return false; }
}

function requestKey(request: { remoteAddress?: string }): string {
  return request.remoteAddress?.replace(/^::ffff:/i, "") || "unknown";
}

function connectionId(value: unknown): string {
  if (typeof value !== "string" || !/^[0-9a-f-]{36}$/i.test(value)) throw new Error("connection id is invalid");
  return value;
}

function isMcpConnectionFailure(error: unknown): boolean {
  return error instanceof McpQueryError && error.message.startsWith("DingTalk MCP ");
}

export function createWeeklyReportModule(config: Config, repository: WeeklyReportRepository = new InMemoryWeeklyReportRepository()): RelayModule {
  if (!config.weeklyReport) return { name: "weekly-reports", register() { return undefined; } };
  let service: WeeklyReportService;
  let scheduler: WeeklyReportScheduler | undefined;
  let qrLogin: DingTalkQrLoginService | undefined;
  const failureNotificationEnabled = Boolean(config.weeklyReport.notificationWebhookUrl && config.weeklyReport.contactMcpUrl);
  let publishFailureEvent: ((event: { id: string; type: "weekly_report_mcp_failure"; source: "dingtalk_table";
    occurredAt: string; dedupKey: string; payload: WeeklyReportMcpFailureEventPayload }) => Promise<void>) | undefined;
  const repairConnections = new Map<string, string | undefined>();
  const requestWindows = new Map<string, { startedAt: number; count: number }>();
  const guard = (request: { url: URL; headers: Readonly<Record<string, string | string[] | undefined>>; remoteAddress?: string }, operation: string, limit: number) => {
    if (!sameOrigin(request)) return { status: 403, body: { error: "Cross-origin weekly report requests are not allowed" } } as const;
    const now = Date.now();
    for (const [key, value] of requestWindows) if (now - value.startedAt >= 60_000) requestWindows.delete(key);
    const key = `${requestKey(request)}:${operation}`;
    const current = requestWindows.get(key);
    if (!current || now - current.startedAt >= 60_000) {
      requestWindows.set(key, { startedAt: now, count: 1 });
      return undefined;
    }
    if (current.count >= limit) return { status: 429, body: { error: "Too many weekly report requests; retry later" } } as const;
    current.count += 1;
    return undefined;
  };
  return {
    name: "weekly-reports",
    initialize() {
      const notifyMcpFailure = async (connection: WeeklyReportConnection, stage: WeeklyReportMcpStage): Promise<void> => {
        if (!failureNotificationEnabled) return;
        try {
          const failure = await repository.beginMcpFailure(connection.id, "connection_unavailable", stage, new Date().toISOString());
          if (!failure.shouldNotify) return;
          const eventId = `weekly-report-mcp-${connection.id}-${stage}-${failure.startedAt.replace(/[^0-9A-Za-z]/g, "")}`;
          if (!publishFailureEvent) throw new Error("weekly report notification event bus is unavailable");
          await publishFailureEvent({ id: eventId, type: "weekly_report_mcp_failure", source: "dingtalk_table",
            occurredAt: new Date().toISOString(), dedupKey: eventId,
            payload: { connectionId: connection.id, name: connection.name, failureStartedAt: failure.startedAt, stage } });
          await repository.markMcpFailureNotified(connection.id, "connection_unavailable", stage, new Date().toISOString());
        } catch (notificationError) {
          console.error(JSON.stringify({ event: "weekly-report.mcp-failure-notification.error", connectionId: connection.id, stage,
            error: notificationError instanceof Error ? notificationError.message : "notification failed" }));
        }
      };
      const stageForJob = (job: WeeklyReportJob): WeeklyReportMcpStage => {
        if (job.stage) return job.stage;
        return shanghaiDateTime(new Date()).slice(11, 16) >= "16:30" ? "writeback_1630" : "check_14";
      };
      scheduler = startWeeklyReportScheduler(config.notificationQueue, async (job) => {
        const results: Array<{ connectionId: string; result: unknown }> = [];
        const failures: string[] = [];
        for (const connection of await repository.listConnections()) {
          try {
            const result = await service.autoApply(connection.id, job.stage);
            results.push({ connectionId: connection.id, result });
            if (result.status === "mcp_unavailable" || result.status === "manual_required") await notifyMcpFailure(connection, result.stage);
          }
          catch (error) {
            failures.push(connection.id);
            if (failureNotificationEnabled && isMcpConnectionFailure(error)) {
              await notifyMcpFailure(connection, stageForJob(job));
            }
            console.error(JSON.stringify({ event: "weekly-report.automation.error", connectionId: connection.id,
              error: error instanceof Error ? error.message : "weekly report automation failed" }));
          }
        }
        if (failures.length) throw new Error(`weekly report automation failed for ${failures.length} connection(s)`);
        return JSON.stringify({ checked: results.length, results });
      });
    },
    register({ capabilities, events, http }) {
      publishFailureEvent = event => events.publish(event);
      service = new WeeklyReportService(config.weeklyReport!, repository,
        (input, signal) => capabilities.invoke("ai.text.generate", input, { signal }),
        event => events.publish(event), config.ai?.maxOutputTokens ?? 768);
      qrLogin = config.dingTalkMcpSession ? new DingTalkQrLoginService(config.dingTalkMcpSession) : undefined;
      const api = async (operation: () => Promise<unknown>, success = 200) => {
        try { return { status: success, body: await operation() }; }
        catch (error) {
          if (error instanceof DingTalkMcpSessionError) {
            return { status: error.code === "login_required" ? 409 : 503, body: { error: error.code } };
          }
          if (error instanceof McpQueryError) return { status: 502, body: { error: "weekly report source unavailable" } };
          const message = error instanceof Error ? error.message : "weekly report request failed";
          if (/required|invalid|object|connection id|run does not/.test(message)) return { status: 400, body: { error: message } };
          if (/not found|disabled/.test(message)) return { status: 404, body: { error: message } };
          if (/AI/.test(message)) return { status: 503, body: { error: "weekly report AI summary unavailable" } };
          return { status: 503, body: { error: "weekly report request failed" } };
        }
      };
      const cleanup = [
        capabilities.register({ name: "weekly-reports.status", description: "Read the durable weekly report automation status.", access: "read",
          inputSchema: { type: "object", additionalProperties: false }, execute: async () => ({ schedule: WEEKLY_REPORT_SCHEDULE,
            scheduler: await scheduler?.status() ?? { state: "starting" }, connections: (await repository.listConnections()).length }) }),
        capabilities.register({ name: "weekly-reports.configure", description: "Store one user's encrypted DingTalk MCP connection and report selection.", access: "action",
          inputSchema: { type: "object", required: ["name", "url", "group", "position"], additionalProperties: false }, execute: input => service.configure(input) }),
        capabilities.register({ name: "weekly-reports.preview", description: "Read current and previous workweek data and generate a fresh AI weekly report preview.", access: "action",
          inputSchema: { type: "object", required: ["connectionId"], additionalProperties: false }, execute: input => service.preview(connectionId(object(input).connectionId)) }),
        capabilities.register({ name: "weekly-reports.apply", description: "Write a frozen AI weekly report preview back to the DingTalk table.", access: "action",
          inputSchema: { type: "object", required: ["connectionId"], additionalProperties: false }, execute: input => { const value = object(input); return service.apply(connectionId(value.connectionId), typeof value.runId === "string" ? value.runId : undefined); } }),
        http.register({ id: "weekly-reports.page", method: "GET", access: "authenticated", requiredPermissions: ["weekly-report:read"], match: exactPath("/weekly-reports"), handle: request => {
          const id = request.url.searchParams.get("connectionId");
          const query = id && /^[0-9a-f-]{36}$/i.test(id) ? `?connectionId=${encodeURIComponent(id)}` : "";
          return { status: 302, headers: { location: `/management${query}#weekly` }, body: "" };
        } }),
        http.register({ id: "weekly-reports.configure", method: "POST", access: "authenticated", requiredPermissions: ["weekly-report:read"], match: exactPath("/api/v1/weekly-reports/config"), handle: request => {
          const denied = guard(request, "configure", 10); return denied ?? api(() => service.configure(request.body), 201);
        } }),
        http.register({ id: "weekly-reports.profile", method: "GET", access: "authenticated", requiredPermissions: ["weekly-report:read"], match: exactPath("/api/v1/weekly-reports/config"), handle: request => {
          const denied = guard(request, "profile", 20); return denied ?? api(() => service.profile(connectionId(request.url.searchParams.get("connectionId"))));
        } }),
        http.register({ id: "weekly-reports.preview", method: "POST", access: "authenticated", requiredPermissions: ["weekly-report:read"], match: exactPath("/api/v1/weekly-reports/preview"), handle: request => {
          const denied = guard(request, "preview", 5); return denied ?? api(() => service.preview(connectionId(object(request.body).connectionId)));
        } }),
        http.register({ id: "weekly-reports.apply", method: "POST", access: "authenticated", requiredPermissions: ["weekly-report:operate"], match: exactPath("/api/v1/weekly-reports/apply"), handle: request => {
          const denied = guard(request, "apply", 5); return denied ?? api(() => { const value = object(request.body); return service.apply(connectionId(value.connectionId), typeof value.runId === "string" ? value.runId : undefined); }, 202);
        } }),
        http.register({ id: "weekly-reports.mcp-repair-start", method: "POST", access: "authenticated", requiredPermissions: ["weekly-report:operate"], match: exactPath("/api/v1/weekly-reports/mcp-repair/start"), handle: request => {
          const denied = guard(request, "mcp-repair-start", 3); return denied ?? api(async () => {
            if (!qrLogin) throw new Error("MCP repair is not configured");
            const value = object(request.body);
            const id = value.connectionId === undefined ? undefined : connectionId(value.connectionId);
            if (id && !await repository.getConnection(id)) throw new Error("weekly report connection was not found");
            const qr = await qrLogin.start();
            repairConnections.set(qr.id, id);
            return { repairId: qr.id, qrDataUrl: qr.qrDataUrl, expiresAt: qr.expiresAt };
          });
        } }),
        http.register({ id: "weekly-reports.mcp-repair-poll", method: "POST", access: "authenticated", requiredPermissions: ["weekly-report:operate"], match: exactPath("/api/v1/weekly-reports/mcp-repair/poll"), handle: request => {
          const denied = guard(request, "mcp-repair-poll", 90); return denied ?? api(async () => {
            if (!qrLogin) throw new Error("MCP repair is not configured");
            const value = object(request.body);
            const id = value.connectionId === undefined ? undefined : connectionId(value.connectionId);
            if (typeof value.repairId !== "string" || !/^[0-9a-f-]{36}$/i.test(value.repairId)) throw new Error("repair id is invalid");
            if (!repairConnections.has(value.repairId) || repairConnections.get(value.repairId) !== id) throw new Error("repair session does not belong to connection");
            const snapshot = await qrLogin.poll(value.repairId);
            if (snapshot.status === "authenticated") {
              if (!snapshot.endpoint) throw new DingTalkMcpSessionError("invalid_response");
              repairConnections.delete(value.repairId);
              const profile = snapshot.profile;
              if (!id) {
                const url = await service.verifyMcpConnectionUrl(snapshot.endpoint.url);
                return { status: "authenticated", expiresAt: snapshot.expiresAt, url, ...(profile ? { profile } : {}) };
              }
              const connection = await service.replaceConnectionUrl(id, snapshot.endpoint.url);
              return { status: "authenticated", expiresAt: snapshot.expiresAt, connectionId: connection.id, url: snapshot.endpoint.url,
                ...(profile ? { profile } : {}) };
            }
            if (snapshot.status === "failed" || snapshot.status === "expired") repairConnections.delete(value.repairId);
            return { status: snapshot.status, expiresAt: snapshot.expiresAt, ...(snapshot.error ? { error: snapshot.error } : {}) };
          });
        } }),
        http.register({ id: "weekly-reports.status", method: "GET", access: "authenticated", requiredPermissions: ["weekly-report:read"], match: exactPath("/api/v1/weekly-reports/status"),
          handle: async () => ({ status: 200, body: { repairAvailable: Boolean(config.dingTalkMcpSession), schedule: WEEKLY_REPORT_SCHEDULE,
            scheduler: await scheduler?.status() ?? { state: "starting" }, connections: (await repository.listConnections()).length } }) }),
      ];
      return async () => { await scheduler?.close(); qrLogin?.close(); repairConnections.clear(); cleanup.forEach(remove => remove()); };
    },
  };
}
