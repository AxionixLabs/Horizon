import assert from "node:assert/strict";
import { it } from "node:test";
import { createRelayApplication } from "../../src/application.js";
import { createRelayHttpServer } from "../../src/server.js";
import { createReleaseTestingModule } from "../../src/release-testing/module.js";
import { InMemoryReleaseTestingRepository } from "../../src/release-testing/repository.js";
import { observeReleaseRepository } from "../../src/release-testing/observable-repository.js";
import { SecurityService } from "../../src/security/service.js";
import { loadAuthConfig } from "../../src/security/auth-config.js";
import type { ApiPrincipal } from "../../src/core/http-routes.js";
import { flowActor } from "../helpers/release-flow-http.js";
import { listenForBrowser } from "../helpers/browser-server.js";

it("authenticates SSE, pushes only invalidation, revokes live access and shuts down active streams", async () => {
  const repository = observeReleaseRepository(new InMemoryReleaseTestingRepository());
  const app = createRelayApplication([createReleaseTestingModule(repository)]), policy = new SecurityService(loadAuthConfig({}));
  let principal: ApiPrincipal | undefined;
  app.setAuthenticator({ authenticate: async () => principal, authorize: (user, route) => policy.authorize(user, route) });
  const server = createRelayHttpServer({ notificationQueue: { driver: "inline" } }, app), base = await listenForBrowser(server);
  const endpoint = base + "/api/v1/management/events";
  const decoder = new TextDecoder();
  try {
    assert.equal((await fetch(endpoint)).status, 401);
    principal = { ...flowActor(), permissions: [] }; assert.equal((await fetch(endpoint)).status, 403);
    principal = flowActor();
    const response = await fetch(endpoint, { signal: AbortSignal.timeout(8000) });
    assert.equal(response.headers.get("content-type"), "text/event-stream; charset=utf-8");
    assert.equal(response.headers.get("x-accel-buffering"), "no");
    const reader = response.body!.getReader();
    assert.match(decoder.decode((await reader.read()).value), /event: ready/);
    await repository.savePersonnel([{ id: "private-id", name: "private-name", userId: "private-user", enabled: true, createdAt: "now", updatedAt: "now" }]);
    const event = decoder.decode((await reader.read()).value);
    assert.match(event, /event: change/); assert.doesNotMatch(event, /private/);
    principal = undefined; repository.changes.invalidate(); assert.equal((await reader.read()).done, true);
    principal = flowActor(); const active = await fetch(endpoint, { signal: AbortSignal.timeout(8000) }); const activeReader = active.body!.getReader(); await activeReader.read();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await assert.rejects(activeReader.read());
  } finally { server.closeAllConnections(); if (server.listening) await new Promise<void>(resolve => server.close(() => resolve())); await app.dispose(); }
});
