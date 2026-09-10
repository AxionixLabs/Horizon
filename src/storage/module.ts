import { exactPath } from "../core/http-routes.js";
import type { RelayModule } from "../core/module.js";
import { PostgresDatabase } from "./database.js";

export function createStorageModule(database: PostgresDatabase): RelayModule {
  return {
    name: "storage",
    initialize: () => database.initialize(),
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
        unregisterRoute();
        unregisterCapability();
        await database.close();
      };
    },
  };
}
