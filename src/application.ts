import type { Config } from "./config.js";
import type { RelayModule } from "./core/module.js";
import { RelayRuntime } from "./core/runtime.js";
import { createNotificationModule } from "./notifications/module.js";
import { createTestManagementModule } from "./testing/module.js";

export type RelayApplication = RelayRuntime;

export function createRelayApplication(modules: Iterable<RelayModule> = []): RelayApplication {
  const runtime = new RelayRuntime();
  for (const module of modules) runtime.register(module);
  return runtime;
}

export function createDefaultRelayApplication(config: Config): RelayApplication {
  return createRelayApplication([
    createNotificationModule(config),
    createTestManagementModule(),
  ]);
}
