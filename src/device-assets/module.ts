import { exactPath, type ApiRequest, type ApiResponse } from "../core/http-routes.js";
import type { RelayModule } from "../core/module.js";
import type { ZentaoUser } from "../reporting/zentao.js";
import { DeviceAssetClientSettingsError, type DeviceAssetClientService } from "./client-service.js";
import { DeviceAssetRequestError, type DeviceAssetService } from "./service.js";

const REPORT_PATH = "/device-assets/report";
const LOOKUP_PATH = "/device-assets/lookup";
const CLIENTS_PATH = "/api/v1/management/device-asset-clients";
const ZENTAO_USERS_PATH = `${CLIENTS_PATH}/zentao-users`;
const RETURN_PATH = /^\/device-assets\/([A-Za-z0-9-]{1,128})\/return$/;

/** 允许浏览器跨域调试；接口不依赖 Cookie，所以放开 Origin。 */
const CORS: Readonly<Record<string, string>> = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, POST, OPTIONS",
  "access-control-allow-headers": "content-type, x-client-account",
  "access-control-max-age": "600",
};

function header(headers: ApiRequest["headers"], name: string): string | undefined {
  const value = headers[name];
  const first = Array.isArray(value) ? value[0] : value;
  const trimmed = first?.trim();
  return trimmed || undefined;
}

/** 拒绝原因写入服务端日志，便于联调。 */
function logRejected(path: string, status: number, reason: string): void {
  console.warn(JSON.stringify({ event: "device-assets.rejected", path, status, reason }));
}

const FIELD_LABELS: Record<string, string> = {
  serial: "序列号", brand: "品牌", model: "型号", osVersion: "系统版本", internalUse: "内测用途", version: "版本号",
};

const ERROR_MESSAGES: Record<string, string> = {
  "body is not a JSON object": "请求内容必须是 JSON 对象",
  "version is not a positive integer": "版本号必须是大于 0 的整数",
  "serial has invalid characters or length": "序列号需为 4–64 位，只能包含字母、数字及 . _ : -",
  "category is not phone": "设备资产接口仅支持手机类别",
  "imei already exists": "该 IMEI 对应的设备已存在，请勿重复上报",
  "serial already exists": "该序列号对应的设备已存在，请勿重复上报",
  "imei is missing or invalid": "请提供有效的 IMEI（14–16 位数字）",
  "asset not found for imei": "未找到该 IMEI 对应的资产",
  "asset not found": "资产不存在",
  "asset is not borrowed": "该设备当前未处于借出状态，无法归还",
  "version mismatch": "设备信息已变化，请重新查询最新版本后再试",
};

/** 把内部校验原因映射为前端可直接展示的业务文案，不把英文原始错误暴露给调用方。 */
function businessErrorMessage(reason: string, status: number): string {
  const fixed = ERROR_MESSAGES[reason];
  if (fixed) return fixed;
  const notString = /^([A-Za-z0-9_]+) is not a string$/.exec(reason);
  if (notString) return `${FIELD_LABELS[notString[1]!] ?? "字段"}格式不正确`;
  const tooLong = /^([A-Za-z0-9_]+) exceeds (\d+) characters$/.exec(reason);
  if (tooLong) return `${FIELD_LABELS[tooLong[1]!] ?? "字段"}不能超过 ${tooLong[2]} 个字符`;
  if (status === 404) return "资产不存在";
  if (status === 409) return "设备状态冲突，请刷新后重试";
  if (status === 412) return "设备信息已变化，请重新查询后重试";
  return "请求参数有误，请检查后重试";
}

export function createDeviceAssetsModule(service: DeviceAssetService, clients: DeviceAssetClientService,
  zentaoUsers?: () => Promise<readonly ZentaoUser[]>): RelayModule {
  const accountOf = (headers: ApiRequest["headers"]): string | undefined =>
    header(headers, "x-client-account")?.toLowerCase();

  const actorOf = (headers: ApiRequest["headers"]): string => `iris:${accountOf(headers)}`;

  const errorResponse = (path: string, status: 400 | 403, message: string, logReason = message): ApiResponse => {
    logRejected(path, status, logReason);
    return { status, body: { error: message }, headers: { ...CORS, "cache-control": "no-store" } };
  };

  const respond = async (path: string, work: () => Promise<unknown>, status = 200): Promise<ApiResponse> => {
    try {
      return { status, body: await work(), headers: { ...CORS, "cache-control": "no-store" } };
    } catch (error) {
      if (error instanceof DeviceAssetRequestError) {
        logRejected(path, error.status, error.reason);
        return { status: error.status, body: { error: businessErrorMessage(error.reason, error.status) }, headers: { ...CORS, "cache-control": "no-store" } };
      }
      throw error;
    }
  };

  /** 每次请求读取最新白名单；资产管理员保存后立即生效，不需要重启。 */
  const authorizeClient = async (path: string, headers: ApiRequest["headers"]): Promise<ApiResponse | undefined> => {
    const account = accountOf(headers);
    if (!account) return errorResponse(path, 400, "缺少客户端账号标识", "missing x-client-account");
    if (!(await clients.isAllowed(account))) {
      return errorResponse(path, 403, "客户端账号未授权", `account ${account} is not allowed`);
    }
    return undefined;
  };

  const respondClients = async (work: () => Promise<unknown>): Promise<ApiResponse> => {
    try {
      return { status: 200, body: await work(), headers: { "cache-control": "no-store" } };
    } catch (error) {
      if (error instanceof DeviceAssetClientSettingsError) {
        return { status: error.status, body: { error: error.message }, headers: { "cache-control": "no-store" } };
      }
      throw error;
    }
  };

  return {
    name: "device-assets",
    register({ http }) {
      const cleanups = [
        http.register({ id: "device-assets.preflight", method: "OPTIONS",
          match: pathname => pathname === REPORT_PATH || pathname === LOOKUP_PATH || RETURN_PATH.test(pathname) ? {} : undefined,
          handle: () => ({ status: 204, body: undefined, headers: { ...CORS, "cache-control": "no-store" } }) }),
        http.register({ id: "device-assets.report", method: "POST", match: exactPath(REPORT_PATH),
          handle: async request => {
            const rejected = await authorizeClient(REPORT_PATH, request.headers);
            if (rejected) return rejected;
            return respond(REPORT_PATH, () => service.report(request.body, actorOf(request.headers)), 201);
          } }),
        http.register({ id: "device-assets.lookup", method: "GET", match: exactPath(LOOKUP_PATH),
          handle: async request => {
            const rejected = await authorizeClient(LOOKUP_PATH, request.headers);
            if (rejected) return rejected;
            return respond(LOOKUP_PATH, () => service.lookup(request.url.searchParams));
          } }),
        http.register({ id: "device-assets.return", method: "POST", match(pathname) {
          const match = RETURN_PATH.exec(pathname);
          return match?.[1] ? { id: match[1] } : undefined;
        }, handle: async (request, params) => {
          const path = request.url.pathname;
          const rejected = await authorizeClient(path, request.headers);
          if (rejected) return rejected;
          return respond(path, () => service.returnAsset(params.id!, request.body, actorOf(request.headers)));
        } }),
        http.register({ id: "device-assets.clients.read", method: "GET", access: "authenticated",
          requiredPermissions: ["management:read"], match: exactPath(CLIENTS_PATH),
          handle: () => respondClients(() => clients.read()) }),
        http.register({ id: "device-assets.clients.update", method: "PUT", access: "authenticated",
          requiredPermissions: ["management:read"], match: exactPath(CLIENTS_PATH),
          handle: request => respondClients(() => clients.update(request.body,
            request.principal?.username ?? request.principal?.id ?? "unknown")) }),
        http.register({ id: "device-assets.clients.zentao-users", method: "GET", access: "authenticated",
          requiredPermissions: ["management:read"], match: exactPath(ZENTAO_USERS_PATH),
          handle: async () => {
            if (!zentaoUsers) {
              return { status: 503, body: { error: "未配置禅道用户目录，暂时无法选择禅道用户" },
                headers: { "cache-control": "no-store" } };
            }
            try {
              return { status: 200, body: { users: await zentaoUsers() }, headers: { "cache-control": "no-store" } };
            } catch {
              console.error(JSON.stringify({ event: "device-assets.zentao-users.unavailable" }));
              return { status: 503, body: { error: "暂时无法读取禅道用户列表，请稍后重试" },
                headers: { "cache-control": "no-store" } };
            }
          } }),
      ];
      return () => { for (const cleanup of cleanups.reverse()) cleanup(); };
    },
  };
}
