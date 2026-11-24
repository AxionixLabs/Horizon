import { createDefaultRelayApplication, type RelayApplication } from "../../src/application.js";
import type { ApiPrincipal } from "../../src/core/http-routes.js";
import type { Config } from "../../src/config.js";
import { createRelayHttpServer as httpServer } from "../../src/server.js";
import { loadAuthConfig } from "../../src/security/auth-config.js";
import { SecurityService } from "../../src/security/service.js";
import { createSecurityModule } from "../../src/security/module.js";
import { rolePermissions } from "../../src/security/types.js";

/** Explicit identity fixture for business/UI regression tests. Authentication boundaries
 * and cookies are exercised separately in auth.test.ts and auth-browser.test.ts. */
export function useTestIdentity(application: RelayApplication): RelayApplication {
  const principal: ApiPrincipal = { kind: "user", id: "test-super-admin", username: "fixture", displayName: "测试管理员",
    roles: ["super_admin"], groups: [], permissions: rolePermissions(["super_admin"]) };
  const policy = new SecurityService(loadAuthConfig({}));
  if (!application.http.resolve("GET", "/api/v1/auth/me")) application.register(createSecurityModule(policy));
  application.setAuthenticator({ authenticate: async () => principal, authorize: (user, route) => policy.authorize(user, route) });
  return application;
}
export function createRelayHttpServer(config: Parameters<typeof httpServer>[0], application: RelayApplication) {
  return httpServer(config, useTestIdentity(application));
}
export function createRelayServer(config: Config, application = createDefaultRelayApplication(config)) {
  return createRelayHttpServer(config, application);
}
