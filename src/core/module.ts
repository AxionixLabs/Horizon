import type { CapabilityRegistry } from "./capability-registry.js";
import type { HttpRouteRegistry } from "./http-routes.js";
import type { EventBus } from "../events/event-bus.js";

export type ModuleCleanup = () => Promise<void> | void;

export interface RelayModuleContext {
  events: EventBus;
  capabilities: CapabilityRegistry;
  http: HttpRouteRegistry;
}

export interface RelayModule {
  readonly name: string;
  initialize?(context: RelayModuleContext): Promise<void> | void;
  register(context: RelayModuleContext): ModuleCleanup | void;
}
