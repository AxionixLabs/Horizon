import { exactPath } from "../core/http-routes.js";
import type { RelayModule } from "../core/module.js";
import type { DeskflowUpdateConfig } from "./config.js";
import { IrisReleaseSource } from "./iris-release.js";
import { registerCatalog } from "./catalog-routes.js";
import { checkDeskflowUpdate, InvalidDeskflowVersion, parseDeskflowCurrentVersion } from "./manifest.js";

const NO_STORE = { "cache-control": "no-store" } as const;

export function createDeskflowUpdateModule(config: DeskflowUpdateConfig, cacheDirectory?: string): RelayModule {
  return {
    name: "deskflow-update",
    register({ http }) {
      const iris = new IrisReleaseSource(config, fetch, cacheDirectory);
      const removeCatalog = registerCatalog(http, process.platform === "win32" ? "Z:/iris/releases" : "/mnt/iris/releases", config);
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
            return { status: 200, body: checkDeskflowUpdate(current, iris.current()), headers: NO_STORE };
          } catch (error) {
            if (error instanceof InvalidDeskflowVersion) {
              return { status: 400, body: { error: error.message }, headers: NO_STORE };
            }
            throw error;
          }
        },
      });
      return () => {
        removeCatalog();
        removeVersion();
        iris.dispose();
      };
    },
  };
}
