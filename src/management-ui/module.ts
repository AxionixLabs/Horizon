import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { Readable } from "node:stream";
import type { RelayModule } from "../core/module.js";

export const MANAGEMENT_CSP = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; font-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'";

/** Only the dedicated build directory is public; no arbitrary filesystem paths. */
export function createManagementUiModule(directory = resolve("dist/frontend")): RelayModule {
  const types: Record<string, string> = { js: "text/javascript; charset=utf-8", css: "text/css; charset=utf-8", png: "image/png", svg: "image/svg+xml", woff2: "font/woff2" };
  return {
    name: "management-ui",
    register({ http }) {
      const cleanups = [
        http.register({ id: "management-ui.release-report-resource", method: "GET", match: path => {
          const file = path === "/management/release-report.css" ? "release-report.css" : path === "/management/release-report.js" ? "release-report.js" : undefined;
          return file ? { file } : undefined;
        }, async handle(_request, params) {
          try { return { status: 200, contentType: "application/octet-stream", body: Readable.from([await readFile(resolve(directory, params.file!))]), headers: { "content-type": params.file!.endsWith(".css") ? types.css! : types.js!, "cache-control": "no-cache", "x-content-type-options": "nosniff" } }; }
          catch { return { status: 404, body: { error: "报告阅读资源未就绪" } }; }
        } }),
        http.register({ id: "management-ui.report-style", method: "GET", match: path => {
          const file = ["report-document.css", "qa-report.css", "report-workspace.css"].find(file => path === `/management/${file}`);
          return file ? { file } : undefined;
        }, async handle(_request, params) {
          try { return { status: 200, contentType: "application/octet-stream", body: Readable.from([await readFile(resolve(directory, params.file!))]), headers: { "content-type": "text/css; charset=utf-8", "cache-control": "no-cache", "x-content-type-options": "nosniff" } }; }
          catch { return { status: 404, body: { error: "报告样式资源未就绪" } }; }
        } }),
        http.register({ id: "management-ui.page", method: "GET", match: path => path === "/management" || path === "/management/" ? {} : undefined,
          async handle() {
            try { return { status: 200, contentType: "text/html", contentSecurityPolicy: MANAGEMENT_CSP, body: await readFile(resolve(directory, "index.html"), "utf8") }; }
            catch { return { status: 503, body: { error: "管理平台资源未就绪，请执行 npm run build:frontend" } }; }
          } }),
        http.register({ id: "management-ui.asset", method: "GET", match: path => {
          const match = /^\/management\/assets\/([a-zA-Z0-9_-]+\.([a-z0-9]+))$/.exec(path);
          return match && types[match[2]!] ? { file: match[1]!, extension: match[2]! } : undefined;
        }, async handle(_request, params) {
          try {
            const body = await readFile(resolve(directory, "assets", params.file!));
            return { status: 200, contentType: "application/octet-stream", body: Readable.from([body]), headers: {
              "content-type": types[params.extension!]!, "cache-control": "public, max-age=31536000, immutable", "x-content-type-options": "nosniff",
            } };
          } catch { return { status: 404, body: { error: "资源不存在" } }; }
        } }),
      ];
      return () => { for (const cleanup of cleanups.reverse()) cleanup(); };
    },
  };
}
