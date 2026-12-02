import { exactPath } from "../core/http-routes.js";
import type { RelayModule } from "../core/module.js";

/** Foundation only. Business hosts must explicitly compose their registry, access policy and worker. */
export function createWorkflowFrameworkModule(): RelayModule {
  const status = () => ({ version: 1, state: "unconfigured", executionEnabled: false,
    registeredWorkflows: 0, registeredActions: 0, modes: ["draft", "proposal"] });
  return { name: "workflows", register({ http, capabilities }) {
    const cleanups = [
      capabilities.register({ name: "workflows.status", description: "Read dormant work framework status without contacting AI or storage.",
        access: "read", inputSchema: { type: "object", additionalProperties: false }, execute: status }),
      http.register({ id: "workflows.status", method: "GET", access: "admin", requiredPermissions: ["settings:read"],
        match: exactPath("/api/v1/workflows/status"), handle: () => ({ status: 200, body: status(), headers: { "cache-control": "no-store" } }) }),
    ];
    return () => cleanups.reverse().forEach(cleanup => cleanup());
  } };
}
