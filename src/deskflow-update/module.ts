import { exactPath } from "../core/http-routes.js";
import type { RelayModule } from "../core/module.js";
import type { DeskflowUpdateConfig } from "./config.js";
import { DeskflowReleaseUnavailable, GitlabDeskflowReleaseSource, type DeskflowReleaseSource } from "./gitlab-client.js";
import { IrisGithubReleaseSource } from "./iris-release.js";
import { checkDeskflowUpdate, InvalidDeskflowManifest, InvalidDeskflowVersion, parseDeskflowCurrentVersion } from "./manifest.js";

const NO_STORE = { "cache-control": "no-store" } as const;

// Keep a slow ZIP check alive for subsequent clients without holding the current request past its timeout.
async function lookupIrisRelease(source: IrisGithubReleaseSource | undefined) {
  if (!source) return undefined;
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new DeskflowReleaseUnavailable()), 25_000);
  });
  try {
    return await Promise.race([source.latest(), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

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
  legacySource?: DeskflowReleaseSource): RelayModule {
  const gitlab = legacySource ?? (config.gitlabBaseUrl === undefined ? undefined : new GitlabDeskflowReleaseSource(config));
  return {
    name: "deskflow-update",
    register({ http }) {
      const iris = config.iris && config.iris.mode !== "paused" ? new IrisGithubReleaseSource(config.iris) : undefined;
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
            const current = parseDeskflowCurrentVersion(versions[0]!);
            const manifest = config.iris?.mode === "paused"
              ? undefined
              : (await lookupIrisRelease(iris)) ?? await gitlab?.latest(request.signal);
            return { status: 200, body: checkDeskflowUpdate(current, manifest), headers: NO_STORE };
          } catch (error) {
            if (error instanceof InvalidDeskflowVersion) {
              return { status: 400, body: { error: error.message }, headers: NO_STORE };
            }
            return unavailable(error);
          }
        },
      });
      const removeDownload = gitlab && http.register({
        id: "deskflow.download",
        method: "GET",
        match: downloadPath,
        async handle(request, params) {
          if ([...request.url.searchParams.keys()].length > 0) {
            return { status: 400, body: { error: "Download query parameters are not supported" }, headers: NO_STORE };
          }
          try {
            const download = await gitlab.download(params.tag!, params.fileName!, request.signal);
            return { status: 200, body: download.stream, contentType: "application/octet-stream" as const,
              headers: { ...NO_STORE, "content-disposition": `attachment; filename="${download.fileName}"`,
                "x-content-type-options": "nosniff", ...(download.size === undefined ? {} : { "content-length": String(download.size) }) } };
          } catch (error) { return unavailable(error); }
        },
      });
      return () => {
        removeDownload?.();
        removeVersion();
        iris?.dispose();
      };
    },
  };
}
