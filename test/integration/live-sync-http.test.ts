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
import { setTimeout as delay } from "node:timers/promises";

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

it("releases all subscriptions through concurrent reconnects, client cancellation and module disposal", { timeout: 15000 }, async t => {
  const repository = observeReleaseRepository(new InMemoryReleaseTestingRepository());
  const app = createRelayApplication([createReleaseTestingModule(repository)]), policy = new SecurityService(loadAuthConfig({}));
  app.setAuthenticator({ authenticate: async () => flowActor(), authorize: (user, route) => policy.authorize(user, route) });
  const server = createRelayHttpServer({ notificationQueue: { driver: "inline" } }, app), base = await listenForBrowser(server);
  let active = 0, opened = 0, closed = 0;
  const subscribe = repository.changes.subscribe.bind(repository.changes);
  t.mock.method(repository.changes, "subscribe", (listener: () => void) => {
    active++; opened++; const stop = subscribe(listener);
    return () => { active--; closed++; stop(); };
  });
  const controllers: AbortController[] = [];
  const open = async () => {
    const controller = new AbortController(); controllers.push(controller);
    const response = await fetch(base + "/api/v1/management/events", { signal: controller.signal });
    assert.equal(response.status, 200);
    const reader = response.body!.getReader(); assert.match(new TextDecoder().decode((await reader.read()).value), /event: ready/);
    return { controller, reader };
  };
  const expectActive = async (count: number) => {
    for (let i = 0; i < 100 && active !== count; i++) await delay(10);
    assert.equal(active, count);
  };
  try {
    const first = await Promise.all(Array.from({ length: 20 }, open)); assert.equal(active, 20);
    for (const client of first.slice(0, 10)) client.controller.abort();
    await expectActive(10);
    repository.changes.invalidate();
    const events = await Promise.all(first.slice(10).map(async client => new TextDecoder().decode((await client.reader.read()).value)));
    assert.ok(events.every(event => event === "event: change\ndata: {}\n\n"));
    for (const client of first.slice(10)) client.controller.abort();
    await expectActive(0);
    const next = await Promise.all(Array.from({ length: 20 }, open)); assert.equal(active, 20);
    const endings = next.map(client => client.reader.read());
    await app.dispose(); assert.ok((await Promise.all(endings)).every(result => result.done));
    await expectActive(0); assert.equal(opened, 40); assert.equal(closed, 40);
  } finally {
    controllers.forEach(controller => controller.abort()); server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve())); await app.dispose();
  }
});
