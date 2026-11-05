import { exactPath } from "../core/http-routes.js";
import type { RelayModule } from "../core/module.js";
import type { DeskflowUpdateConfig } from "./config.js";
import { GitlabDeskflowReleaseSource, type DeskflowReleaseSource } from "./gitlab-client.js";
import { checkDeskflowUpdate, InvalidDeskflowManifest, InvalidDeskflowVersion } from "./manifest.js";

const NO_STORE = { "cache-control": "no-store" } as const;

function downloadPath(pathname: string): Record<string, string> | undefined {
  const match = /^\/deskflow\/downloads\/([^/]+)\/([^/]+)$/.exec(pathname);
  if (!match) return undefined;
  try { return { tag: decodeURIComponent(match[1]!), fileName: decodeURIComponent(match[2]!) }; }
  catch { return undefined; }
}

function unavailable(error: unknown) {
  return { status: 503, body: { error: error instanceof InvalidDeskflowManifest
    ? "DeskFlow release metadata is invalid" : "DeskFlow release source is unavailable" }, headers: NO_STORE } as const;
}

export function createDeskflowUpdateModule(config: DeskflowUpdateConfig,
  source: DeskflowReleaseSource = new GitlabDeskflowReleaseSource(config)): RelayModule {
  return {
    name: "deskflow-update",
    register({ http }) {
      const removeVersion = http.register({
        id: "deskflow.version",
        method: "GET",
        match: exactPath("/deskflow/Version"),
        async handle(request) {
          const versions = request.url.searchParams.getAll("currentVersion");
          if ([...request.url.searchParams.keys()].some(key => key !== "currentVersion") || versions.length !== 1) {
            return { status: 400, body: { error: "currentVersion must be a valid semantic version" }, headers: NO_STORE };
          }
          try {
            return { status: 200, body: checkDeskflowUpdate(versions[0]!, await source.latest(request.signal)), headers: NO_STORE };
          } catch (error) {
            if (error instanceof InvalidDeskflowVersion) {
              return { status: 400, body: { error: error.message }, headers: NO_STORE };
            }
            return unavailable(error);
          }
        },
      });
      const removeDownload = http.register({
        id: "deskflow.download",
        method: "GET",
        match: downloadPath,
        async handle(request, params) {
          if ([...request.url.searchParams.keys()].length > 0) {
            return { status: 400, body: { error: "Download query parameters are not supported" }, headers: NO_STORE };
          }
          try {
            const download = await source.download(params.tag!, params.fileName!, request.signal);
            return { status: 200, body: download.stream, contentType: "application/octet-stream" as const,
              headers: { ...NO_STORE, "content-disposition": `attachment; filename="${download.fileName}"`,
                "x-content-type-options": "nosniff", ...(download.size === undefined ? {} : { "content-length": String(download.size) }) } };
          } catch (error) { return unavailable(error); }
        },
      });
      return () => { removeDownload(); removeVersion(); };
    },
  };
}
