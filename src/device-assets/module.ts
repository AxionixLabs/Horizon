import { exactPath, type ApiRequest, type ApiResponse } from "../core/http-routes.js";
import type { RelayModule } from "../core/module.js";
import type { DeviceAssetClientConfig } from "./config.js";
import { DeviceAssetRequestError, type DeviceAssetService } from "./service.js";

const REPORT_PATH = "/device-assets/report";
const LOOKUP_PATH = "/device-assets/lookup";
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

/** 400/403 没有响应体，原因写进服务端日志，便于联调。 */
function logRejected(path: string, status: number, reason: string): void {
  console.warn(JSON.stringify({ event: "device-assets.rejected", path, status, reason }));
}

export function createDeviceAssetsModule(service: DeviceAssetService, config: DeviceAssetClientConfig): RelayModule {
  const accounts = new Set(config.accounts);
  const accountOf = (headers: ApiRequest["headers"]): string | undefined =>
    header(headers, "x-client-account")?.toLowerCase();

  const actorOf = (headers: ApiRequest["headers"]): string => `iris:${accountOf(headers)}`;

  const respond = async (path: string, work: () => Promise<unknown>, status = 200): Promise<ApiResponse> => {
    try {
      return { status, body: await work(), headers: { ...CORS, "cache-control": "no-store" } };
    } catch (error) {
      if (error instanceof DeviceAssetRequestError) {
        logRejected(path, error.status, error.reason);
        return { status: error.status, body: undefined, headers: { ...CORS, "cache-control": "no-store" } };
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
          handle: request => {
            const account = accountOf(request.headers);
            if (!account) { logRejected(REPORT_PATH, 400, "missing x-client-account"); return { status: 400, body: undefined, headers: CORS }; }
            if (!accounts.has(account)) { logRejected(REPORT_PATH, 403, `account ${account} is not allowed`); return { status: 403, body: undefined, headers: CORS }; }
            return respond(REPORT_PATH, () => service.report(request.body, actorOf(request.headers)), 201);
          } }),
        http.register({ id: "device-assets.lookup", method: "GET", match: exactPath(LOOKUP_PATH),
          handle: request => {
            const account = accountOf(request.headers);
            if (!account) { logRejected(LOOKUP_PATH, 400, "missing x-client-account"); return { status: 400, body: undefined, headers: CORS }; }
            if (!accounts.has(account)) { logRejected(LOOKUP_PATH, 403, `account ${account} is not allowed`); return { status: 403, body: undefined, headers: CORS }; }
            return respond(LOOKUP_PATH, () => service.lookup(request.url.searchParams));
          } }),
        http.register({ id: "device-assets.return", method: "POST", match(pathname) {
          const match = RETURN_PATH.exec(pathname);
          return match?.[1] ? { id: match[1] } : undefined;
        }, handle: (request, params) => {
          const path = request.url.pathname;
          const account = accountOf(request.headers);
          if (!account) { logRejected(path, 400, "missing x-client-account"); return { status: 400, body: undefined, headers: CORS }; }
          if (!accounts.has(account)) { logRejected(path, 403, `account ${account} is not allowed`); return { status: 403, body: undefined, headers: CORS }; }
          return respond(path, () => service.returnAsset(params.id!, request.body, actorOf(request.headers)));
        } }),
      ];
      return () => { for (const cleanup of cleanups.reverse()) cleanup(); };
    },
  };
}
