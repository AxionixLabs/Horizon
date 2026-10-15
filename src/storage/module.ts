import { exactPath } from "../core/http-routes.js";
import type { RelayModule } from "../core/module.js";
import { PostgresDatabase } from "./database.js";

export function createStorageModule(database: PostgresDatabase): RelayModule {
  let retentionTimer: NodeJS.Timeout | undefined;
  let retentionRun: Promise<void> | undefined;
  const cleanup = () => {
    if (retentionRun) return;
    retentionRun = database.cleanupRetention().catch(error => {
      console.error(JSON.stringify({ event: "storage.retention.error", error: error instanceof Error ? error.message : "retention cleanup failed" }));
    }).finally(() => { retentionRun = undefined; });
  };
  return {
    name: "storage",
    async initialize() {
      await database.initialize();
      cleanup();
      retentionTimer = setInterval(cleanup, 24 * 60 * 60 * 1000);
      retentionTimer.unref();
    },
    register({ capabilities, http }) {
      const unregisterCapability = capabilities.register({
        name: "storage.status",
        description: "Check persistent storage readiness.",
        access: "read",
        inputSchema: { type: "object", additionalProperties: false },
        execute: () => database.status(),
      });
      const unregisterRoute = http.register({
        id: "storage.status",
        method: "GET",
        match: exactPath("/api/v1/storage/status"),
        async handle() { return { status: 200, body: await database.status() }; },
      });
      return async () => {
        if (retentionTimer) clearInterval(retentionTimer);
        await retentionRun;
        unregisterRoute();
        unregisterCapability();
        await database.close();
      };
    },
  };
}
