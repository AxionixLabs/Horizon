import { exactPath, type ApiPrincipal, type ApiResponse } from "../core/http-routes.js";
import type { RelayModule } from "../core/module.js";
import { hasPermission } from "../security/types.js";
import { isWorkday, shanghaiDateTime, type WorkCalendar } from "../integrations/work-calendar.js";
import type { ReleaseTestingRepository, TestPersonnel } from "../release-testing/types.js";
import { CalendarProvider } from "../reporting/calendar-provider.js";
import { ImeiConflictError } from "./errors.js";
import { PhoneLoanError, type AssetListQuery, type PhoneLoanService } from "./service.js";
import type { PhoneLoanNotificationConfig } from "./config.js";
import type { PhoneLoanTemplateService } from "./template-service.js";
import { isNotificationTemplateKey } from "./templates.js";
import type { AssetView, BorrowAssetInput, CreateAssetInput, UpdateAssetInput } from "./types.js";

const PATH = "/api/v1/management/phone-loans";
const TEMPLATES_PATH = "/api/v1/management/asset-notification-templates";
const INTERVAL_MS = 15_000;
const MANAGE_PERMISSION = ["assets:manage"];
const ASSET_READ_PERMISSION = ["assets:read"];
const ASSET_BORROW_PERMISSION = ["assets:borrow"];
const ASSET_RETURN_PERMISSION = ["assets:return"];

function input(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new PhoneLoanError("invalid", "请求内容无效");
  return value as Record<string, unknown>;
}

function version(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1) {
    throw new PhoneLoanError("invalid", "设备版本无效");
  }
  return value;
}

function queryText(params: URLSearchParams, name: string): string | undefined {
  const value = params.get(name)?.trim();
  return value || undefined;
}

function queryNumber(params: URLSearchParams, name: string): number | undefined {
  const raw = params.get(name);
  if (raw === null || raw === "") return undefined;
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < 1) throw new PhoneLoanError("invalid", `${name} 参数无效`);
  return value;
}

function queryValues(params: URLSearchParams, name: string): string[] | undefined {
  const values = params.getAll(name).flatMap(value => value.split(",")).map(value => value.trim()).filter(Boolean);
  return values.length ? values : undefined;
}

function bodyIds(value: unknown): string[] {
  const body = input(value);
  if (!Array.isArray(body.ids) || body.ids.some(id => typeof id !== "string")) {
    throw new PhoneLoanError("invalid", "资产编号列表无效");
  }
  return body.ids.map(id => id.trim()).filter(Boolean);
}

function listQuery(params: URLSearchParams): AssetListQuery {
  return {
    category: queryValues(params, "category"), keyword: queryText(params, "keyword"),
    status: queryValues(params, "status"), borrowType: queryValues(params, "borrowType"),
    userId: queryValues(params, "userId"), page: queryNumber(params, "page"),
    pageSize: queryNumber(params, "pageSize"),
  };
}

function view(asset: AssetView, personnel: TestPersonnel[]): AssetView {
  const userName = asset.userId ? personnel.find(person => person.userId === asset.userId)?.name : undefined;
  return userName ? { ...asset, userName } : asset;
}

function canManage(principal: ApiPrincipal | undefined): boolean {
  return principal?.kind === "user" && hasPermission(principal, "assets:manage");
}

function canBorrow(principal: ApiPrincipal | undefined): boolean {
  return principal?.kind === "user" && hasPermission(principal, "assets:borrow");
}

function canReturn(principal: ApiPrincipal | undefined): boolean {
  return principal?.kind === "user" && hasPermission(principal, "assets:return");
}

function canExport(principal: ApiPrincipal | undefined): boolean {
  return principal?.kind === "user" && hasPermission(principal, "assets:export");
}

function channelAvailability(config?: PhoneLoanNotificationConfig): { groupReady: boolean } {
  return { groupReady: Boolean(config?.enabled) };
}

async function respond(run: () => Promise<unknown>, status = 200): Promise<ApiResponse> {
  try {
    return { status, body: await run(), headers: { "cache-control": "no-store" } };
  } catch (error) {
    if (!(error instanceof PhoneLoanError)) throw error;
    return { status: error.code === "not_found" ? 404 : error.code === "conflict" ? 409 : 400,
      body: { error: error.message, ...(error instanceof ImeiConflictError ? { field: "imei" } : {}) } };
  }
}

function workdayAfterCalendar(calendar: WorkCalendar): (value: string) => boolean {
  return (value: string) => {
    try {
      return isWorkday(value, calendar);
    } catch {
      // Out-of-range year: fall back to Mon–Fri so a scan is not blocked by a stale calendar file.
      const day = new Date(`${value}T00:00:00Z`).getUTCDay();
      return day !== 0 && day !== 6;
    }
  };
}

export function createPhoneLoanModule(service: PhoneLoanService, templates: PhoneLoanTemplateService,
  directory: Pick<ReleaseTestingRepository, "listPersonnel">, config?: PhoneLoanNotificationConfig,
  clock: () => Date = () => new Date()): RelayModule {
  const calendar = config?.enabled ? new CalendarProvider({ file: config.calendarFile,
    cacheDir: process.env.QA_REPORT_CALENDAR_CACHE_DIR }) : undefined;
  let timer: NodeJS.Timeout | undefined;
  let running: Promise<void> | undefined;
  let tick: (() => Promise<void>) | undefined;
  let lastDate: string | undefined;
  let stopped = false;
  let lastSuccessAt: string | undefined;
  let phase: "idle" | "scan" | "dispatch" | "failed" = "idle";

  function wake() {
    if (!tick || stopped || running) return;
    running = tick().catch(() => {
      console.error(JSON.stringify({ event: "phone-loan.background.failed", phase }));
      phase = "failed";
    }).finally(() => { running = undefined; });
  }

  return {
    name: "phone-loans",
    initialize() {
      if (!calendar) return;
      timer = setInterval(wake, INTERVAL_MS);
      timer.unref();
      wake();
    },
    register({ events, http, capabilities }) {
      if (calendar) tick = async () => {
        const now = clock();
        const timestamp = shanghaiDateTime(now);
        const day = timestamp.slice(0, 10);
        if (day !== lastDate && timestamp.slice(11, 16) >= "17:00") {
          phase = "scan";
          try {
            const schedule = await calendar.forYear(Number(day.slice(0, 4)));
            if (stopped) return;
            if (isWorkday(day, schedule)) await service.scheduleReminders(day, workdayAfterCalendar(schedule));
            lastDate = day;
          } catch {
            console.error(JSON.stringify({ event: "phone-loan.calendar-or-scan.failed", date: day }));
          }
        }
        phase = "dispatch";
        const pending = await service.pending();
        const personnel = await directory.listPersonnel().catch(() => {
          console.error(JSON.stringify({ event: "phone-loan.personnel.failed" }));
          return [];
        });
        let failed = false;
        for (const event of pending) {
          if (stopped) return;
          try {
            const devices = event.devices.map(device => ({ ...device,
              userName: personnel.find(person => person.userId === device.userId)?.name ?? device.userName }));
            await events.publish({ id: event.id, type: "phone_loan", source: "api", occurredAt: now.toISOString(),
              dedupKey: event.id, payload: { ...event, devices } });
            await service.markDispatched(event.id);
          } catch {
            failed = true;
            console.error(JSON.stringify({ event: "phone-loan.dispatch.failed" }));
          }
        }
        phase = failed || (timestamp.slice(11, 16) >= "17:00" && lastDate !== day) ? "failed" : "idle";
        if (phase === "idle") lastSuccessAt = now.toISOString();
      };

      const cleanup = [
        capabilities.register({ name: "phone-loans.status", description: "Read the phone loan notification producer status.",
          access: "read", inputSchema: { type: "object", additionalProperties: false },
          execute: () => ({ notificationsEnabled: Boolean(calendar), phase, lastCheckedDate: lastDate, lastSuccessAt }) }),
        http.register({ id: "phone-loans.status", method: "GET", access: "authenticated",
          requiredPermissions: ["notification:manage"], match: exactPath(`${PATH}/status`), handle: () => respond(async () => {
            await service.list();
            return { ready: true, notificationsEnabled: Boolean(calendar), running: Boolean(timer), phase,
              lastCheckedDate: lastDate, lastSuccessAt };
          }) }),
        http.register({ id: "phone-loans.list", method: "GET", access: "authenticated", guestAllowed: true, requiredPermissions: ASSET_READ_PERMISSION,
          match: exactPath(PATH), handle: request => {
            if (request.url.searchParams.get("export") === "1" && !canExport(request.principal)) return { status: 403, body: { error: "权限不足" } };
            return respond(async () => {
              const personnel = await directory.listPersonnel();
              const userNames = new Map(personnel.map(person => [person.userId, person.name]));
              const devices = await service.list(listQuery(request.url.searchParams), userNames);
              return { devices: devices.items.map(asset => view(asset, personnel)), total: devices.total,
                page: devices.page, pageSize: devices.pageSize, canManage: canManage(request.principal),
                canBorrow: canBorrow(request.principal), canReturn: canReturn(request.principal), canExport: canExport(request.principal),
                personnel: personnel.filter(person => person.enabled).map(({ id, name, userId, enabled }) => ({ id, name, userId, enabled })) };
            });
          } }),
        http.register({ id: "phone-loans.create", method: "POST", access: "authenticated", requiredPermissions: MANAGE_PERMISSION,
          match: exactPath(PATH), handle: request => {
            if (!canManage(request.principal)) return { status: 403, body: { error: "权限不足" } };
            return respond(async () => {
              const personnel = await directory.listPersonnel();
              const asset = await service.create(input(request.body) as CreateAssetInput, request.principal!.id);
              return view(asset, personnel);
            }, 201);
          } }),
        http.register({ id: "phone-loans.delete", method: "DELETE", access: "authenticated", requiredPermissions: MANAGE_PERMISSION,
          match: exactPath(PATH), handle: request => {
            if (!canManage(request.principal)) return { status: 403, body: { error: "权限不足" } };
            return respond(async () => ({ deletedIds: await service.remove(bodyIds(request.body)) }));
          } }),
        http.register({ id: "phone-loans.update", method: "PATCH", access: "authenticated", requiredPermissions: MANAGE_PERMISSION,
          match(path) {
            const match = /^\/api\/v1\/management\/phone-loans\/([a-zA-Z0-9-]+)$/.exec(path);
            return match?.[1] ? { id: match[1] } : undefined;
          }, handle(request, params) {
            if (!canManage(request.principal)) return { status: 403, body: { error: "权限不足" } };
            return respond(async () => {
              const value = input(request.body);
              const personnel = await directory.listPersonnel();
              const asset = await service.update(params.id!, { ...value, version: version(value.version) } as UpdateAssetInput,
                request.principal!.id);
              return view(asset, personnel);
            });
          } }),
        ...(["borrow", "return", "extend"] as const).map(action => http.register({ id: `phone-loans.${action}`, method: "POST",
          access: "authenticated", guestAllowed: action === "borrow", requiredPermissions: action === "borrow" ? ASSET_BORROW_PERMISSION : ASSET_RETURN_PERMISSION, match(path) {
            const match = /^\/api\/v1\/management\/phone-loans\/([a-zA-Z0-9-]+)\/(borrow|return|extend)$/.exec(path);
            return match?.[2] === action ? { id: match[1]! } : undefined;
          }, handle(request, params) {
            if (action === "borrow" ? !canBorrow(request.principal) : !canReturn(request.principal)) return { status: 403, body: { error: "权限不足" } };
            return respond(async () => {
              const value = input(request.body);
              const expected = version(value.version);
              const personnel = await directory.listPersonnel();
              const actor = request.principal!.id;
              if (action === "borrow" && !canManage(request.principal)
                && !personnel.some(person => person.enabled && person.userId === value.userId)) {
                throw new PhoneLoanError("invalid", "请选择有效的使用人");
              }
              const asset = action === "borrow"
                ? await service.borrow(params.id!, { ...value, version: expected } as BorrowAssetInput, actor)
                : action === "return"
                  ? await service.return(params.id!, expected, actor)
                  : await service.extend(params.id!, expected, typeof value.dueDate === "string" ? value.dueDate : "", actor);
              if (action === "borrow") wake();
              return view(asset, personnel);
            });
          } })),
        http.register({ id: "phone-loans.templates.list", method: "GET", access: "authenticated",
          requiredPermissions: MANAGE_PERMISSION, match: exactPath(TEMPLATES_PATH), handle: request => {
            if (!canManage(request.principal)) return { status: 403, body: { error: "权限不足" } };
            return respond(async () => {
              const page = await templates.page();
              return { ...page, channel: channelAvailability(config), canManage: true };
            });
          } }),
        http.register({ id: "phone-loans.templates.save", method: "PUT", access: "authenticated",
          requiredPermissions: MANAGE_PERMISSION, match(path) {
            const match = /^\/api\/v1\/management\/asset-notification-templates\/(loan|overdue)$/.exec(path);
            return match?.[1] ? { key: match[1] } : undefined;
          }, handle(request, params) {
            if (!canManage(request.principal)) return { status: 403, body: { error: "权限不足" } };
            const key = params.key!;
            if (!isNotificationTemplateKey(key)) return { status: 404, body: { error: "通知模板不存在" } };
            return respond(async () => {
              const page = await templates.save(key, input(request.body), request.principal!.id);
              return { ...page, channel: channelAvailability(config), canManage: true };
            });
          } }),
      ];
      return async () => {
        stopped = true;
        clearInterval(timer);
        await calendar?.close();
        await running;
        cleanup.reverse().forEach(remove => remove());
      };
    },
  };
}
