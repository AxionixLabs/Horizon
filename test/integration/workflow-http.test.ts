import assert from "node:assert/strict";
import { once } from "node:events";
import { it } from "node:test";
import type { ApiPrincipal } from "../../src/core/http-routes.js";
import { RelayRuntime } from "../../src/core/runtime.js";
import { createRelayHttpServer } from "../../src/server.js";
import { loadAuthConfig } from "../../src/security/auth-config.js";
import { SecurityService } from "../../src/security/service.js";
import { rolePermissions } from "../../src/security/types.js";
import { createWorkflowFrameworkModule } from "../../src/workflows/module.js";

it("protects the dormant status endpoint with the existing authenticated admin policy", async () => {
  const policy = new SecurityService(loadAuthConfig({}));
  let principal: ApiPrincipal | undefined;
  const runtime = new RelayRuntime().register(createWorkflowFrameworkModule()).setAuthenticator({
    authenticate: async () => principal, authorize: (user, route) => policy.authorize(user, route),
  });
  const server = createRelayHttpServer({ notificationQueue: { driver: "inline" } }, runtime);
  server.listen(0, "127.0.0.1"); await once(server, "listening");
  const address = server.address(); assert.ok(address && typeof address !== "string");
  const url = `http://127.0.0.1:${address.port}/api/v1/workflows/status`;
  try {
    assert.equal((await fetch(url)).status, 401);
    for (const role of ["member", "admin", "super_admin"]) {
      principal = { kind: "user", id: "fixture", roles: [role], permissions: rolePermissions([role]), groups: [] };
      const response = await fetch(url);
      assert.equal(response.status, role === "super_admin" ? 200 : 403);
      if (response.status === 200) {
        assert.equal(response.headers.get("cache-control"), "no-store");
        assert.equal((await response.json()).executionEnabled, false);
      }
    }
    assert.equal((await fetch(url.replace("status", "runs"), { method: "POST", body: "{}", headers: { "content-type": "application/json" } })).status, 404);
    assert.equal(runtime.events.status().published, 0);
  } finally { server.close(); await once(server, "close"); await runtime.dispose(); }
});
