import { exactPath, type ApiPrincipal, type ApiResponse } from "../core/http-routes.js";
import type { RelayModule } from "../core/module.js";
import { isWorkday, shanghaiDateTime } from "../integrations/work-calendar.js";
import type { ReleaseTestingRepository, TestPersonnel } from "../release-testing/types.js";
import { CalendarProvider } from "../reporting/calendar-provider.js";
import { PhoneLoanError, type PhoneLoanService } from "./service.js";
import type { PhoneLoanNotificationConfig } from "./config.js";
import type { PhoneAsset, PhoneDeviceDetails, PhoneLoanDetails } from "./types.js";

const PATH = "/api/v1/management/phone-loans";
const INTERVAL_MS = 15_000;
const READ_PERMISSION = ["management:read"];

function input(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new PhoneLoanError("invalid", "请求内容无效");
  return value as Record<string, unknown>;
}

function optionalText(value: unknown, label: string, max = 200): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "string" || value.trim().length > max) throw new PhoneLoanError("invalid", `${label}格式无效`);
  return value.trim() || undefined;
}

function version(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1) throw new PhoneLoanError("invalid", "设备版本无效");
  return value;
}

function deviceDetails(value: Record<string, unknown>): PhoneDeviceDetails {
  const brand = optionalText(value.brand, "品牌");
  const model = optionalText(value.model, "型号");
  if (!brand || !model) throw new PhoneLoanError("invalid", "品牌和型号不能为空");
  const reminderFrequency = value.reminderFrequency;
  if (reminderFrequency !== undefined && (typeof reminderFrequency !== "number"
    || !Number.isSafeInteger(reminderFrequency) || reminderFrequency < 0)) {
    throw new PhoneLoanError("invalid", "超期通知频率必须是非负整数");
  }
  return { brand, model, reminderFrequency, imei: optionalText(value.imei, "IMEI"),
    purpose: optionalText(value.purpose, "内测用途"), osVersion: optionalText(value.osVersion, "系统版本") };
}

function details(value: Record<string, unknown>, personnel: TestPersonnel[]): PhoneLoanDetails {
  const userId = optionalText(value.userId, "使用人");
  const borrowerId = optionalText(value.borrowerId, "借用人");
  for (const id of [userId, borrowerId]) {
    if (id && !personnel.some(person => person.enabled && person.userId === id)) {
      throw new PhoneLoanError("invalid", "使用人和借用人必须是已启用的钉钉人员");
    }
  }
  return { userId, borrowerId, dueDate: optionalText(value.dueDate, "预计归还日期", 10), note: optionalText(value.note, "备注", 1000) };
}

function view(asset: PhoneAsset, personnel: TestPersonnel[]) {
  return { ...asset, userName: personnel.find(person => person.userId === asset.userId)?.name,
    borrowerName: personnel.find(person => person.userId === asset.borrowerId)?.name };
}

function canManage(principal: ApiPrincipal | undefined): boolean {
  return principal?.kind === "user" && principal.roles.some(role => role === "admin" || role === "super_admin");
}

async function respond(run: () => Promise<unknown>, status = 200): Promise<ApiResponse> {
  try { return { status, body: await run(), headers: { "cache-control": "no-store" } }; }
  catch (error) {
    if (!(error instanceof PhoneLoanError)) throw error;
    return { status: error.code === "not_found" ? 404 : error.code === "conflict" ? 409 : 400, body: { error: error.message } };
  }
}

export function createPhoneLoanModule(service: PhoneLoanService,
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
            if (isWorkday(day, schedule)) await service.scheduleReminders(day);
            lastDate = day;
          } catch {
            console.error(JSON.stringify({ event: "phone-loan.calendar-or-scan.failed", date: day }));
          }
        }
        phase = "dispatch";
        const pending = await service.pending();
        let failed = false;
        for (const event of pending) {
          if (stopped) return;
          try {
            const personnel = event.kind === "overdue-group" ? await directory.listPersonnel() : [];
            const devices = event.devices.map(device => ({ ...device,
              borrowerName: personnel.find(person => person.userId === device.borrowerId)?.name }));
            const deliveries = event.recipientIds.length > 1
              ? event.recipientIds.map((recipient, index) => ({ ...event, id: `${event.id}-${index + 1}`, recipientIds: [recipient], devices }))
              : [{ ...event, devices }];
            for (const delivery of deliveries) {
              await events.publish({ id: delivery.id, type: "phone_loan", source: "api", occurredAt: now.toISOString(),
                dedupKey: delivery.id, payload: delivery });
            }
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
            return { ready: true, notificationsEnabled: Boolean(calendar), running: Boolean(timer), phase, lastCheckedDate: lastDate, lastSuccessAt };
          }) }),
        http.register({ id: "phone-loans.list", method: "GET", access: "authenticated", requiredPermissions: READ_PERMISSION,
          match: exactPath(PATH), handle: request => respond(async () => {
            const [devices, personnel] = await Promise.all([service.list(), directory.listPersonnel()]);
            return { devices: devices.map(asset => view(asset, personnel)), canManage: canManage(request.principal) };
          }) }),
        http.register({ id: "phone-loans.create", method: "POST", access: "admin", requiredPermissions: READ_PERMISSION,
          match: exactPath(PATH), handle: request => {
            if (!canManage(request.principal)) return { status: 403, body: { error: "权限不足" } };
            return respond(async () => {
              const value = input(request.body);
              const personnel = await directory.listPersonnel();
              const asset = await service.create({ ...deviceDetails(value),
                initialLoan: value.initialLoan === undefined ? undefined : details(input(value.initialLoan), personnel),
              }, request.principal!.id);
              return view(asset, personnel);
            }, 201);
          } }),
        http.register({ id: "phone-loans.update", method: "PATCH", access: "admin", requiredPermissions: READ_PERMISSION,
          match(path) {
            const match = /^\/api\/v1\/management\/phone-loans\/([a-zA-Z0-9-]+)$/.exec(path);
            return match?.[1] ? { id: match[1] } : undefined;
          }, handle(request, params) {
            if (!canManage(request.principal)) return { status: 403, body: { error: "权限不足" } };
            return respond(async () => {
              const value = input(request.body);
              const personnel = await directory.listPersonnel();
              const asset = await service.update(params.id!, { ...deviceDetails(value), version: version(value.version) }, request.principal!.id);
              return view(asset, personnel);
            });
          } }),
        ...(["borrow", "return"] as const).map(action => http.register({ id: `phone-loans.${action}`, method: "POST",
          access: "admin", requiredPermissions: READ_PERMISSION, match(path) {
            const match = /^\/api\/v1\/management\/phone-loans\/([a-zA-Z0-9-]+)\/(borrow|return)$/.exec(path);
            return match?.[2] === action ? { id: match[1]! } : undefined;
          }, handle(request, params) {
            if (!canManage(request.principal)) return { status: 403, body: { error: "权限不足" } };
            return respond(async () => {
              const value = input(request.body);
              const expected = version(value.version);
              const personnel = await directory.listPersonnel();
              const actor = request.principal!.id;
              const asset = action === "borrow" ? await service.borrow(params.id!, { ...details(value, personnel), version: expected }, actor)
                : await service.return(params.id!, expected, actor);
              wake();
              return view(asset, personnel);
            });
          } })),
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
