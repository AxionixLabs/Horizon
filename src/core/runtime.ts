import { CapabilityRegistry } from "./capability-registry.js";
import { HttpRouteRegistry } from "./http-routes.js";
import type { ModuleCleanup, RelayModule } from "./module.js";
import { EventBus } from "../events/event-bus.js";

export class RelayRuntime {
  readonly events = new EventBus();
  readonly capabilities = new CapabilityRegistry();
  readonly http = new HttpRouteRegistry();
  private readonly moduleNames = new Set<string>();
  private readonly cleanups: ModuleCleanup[] = [];

  register(module: RelayModule): this {
    if (this.moduleNames.has(module.name)) throw new Error(`module '${module.name}' is already registered`);
    const cleanup = module.register({ events: this.events, capabilities: this.capabilities, http: this.http });
    this.moduleNames.add(module.name);
    if (cleanup) this.cleanups.push(cleanup);
    return this;
  }

  listModules(): string[] {
    return [...this.moduleNames];
  }

  async dispose(): Promise<void> {
    const cleanups = [...this.cleanups].reverse();
    this.cleanups.length = 0;
    this.moduleNames.clear();
    const results = await Promise.allSettled(cleanups.map(async (cleanup) => cleanup()));
    const errors = results
      .filter((result): result is PromiseRejectedResult => result.status === "rejected")
      .map((result) => result.reason);
    if (errors.length > 0) throw new AggregateError(errors, "one or more modules failed to stop");
  }
}
