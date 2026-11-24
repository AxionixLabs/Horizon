import { CapabilityRegistry } from "./capability-registry.js";
import { HttpRouteRegistry } from "./http-routes.js";
import type { ModuleCleanup, RelayModule } from "./module.js";
import { EventBus } from "../events/event-bus.js";
import type { RequestAuthenticator } from "./http-routes.js";

export class RelayRuntime {
  readonly events = new EventBus();
  readonly capabilities = new CapabilityRegistry();
  readonly http = new HttpRouteRegistry();
  private readonly moduleNames = new Set<string>();
  private readonly cleanups: ModuleCleanup[] = [];
  private readonly initializers: Array<() => Promise<void>> = [];
  private initialized = false;
  private initialization?: Promise<void>;
  private authenticator?: RequestAuthenticator;

  setAuthenticator(authenticator: RequestAuthenticator): this {
    this.authenticator = authenticator;
    return this;
  }

  getAuthenticator(): RequestAuthenticator | undefined {
    return this.authenticator;
  }

  register(module: RelayModule): this {
    if (this.moduleNames.has(module.name)) throw new Error(`module '${module.name}' is already registered`);
    const context = { events: this.events, capabilities: this.capabilities, http: this.http };
    const cleanup = module.register(context);
    this.moduleNames.add(module.name);
    if (cleanup) this.cleanups.push(cleanup);
    if (module.initialize) this.initializers.push(async () => module.initialize!(context));
    return this;
  }

  async initialize(): Promise<void> {
    if (this.initialized) return;
    if (this.initialization) return this.initialization;
    const initialization = (async () => {
      try {
        for (const initialize of this.initializers) await initialize();
        this.initialized = true;
      } catch (error) {
        try { await this.dispose(); }
        catch (cleanupError) { throw new AggregateError([error, cleanupError], "runtime initialization and cleanup failed"); }
        throw error;
      }
    })();
    this.initialization = initialization;
    try { await initialization; }
    finally { if (this.initialization === initialization) this.initialization = undefined; }
  }

  listModules(): string[] {
    return [...this.moduleNames];
  }

  async dispose(): Promise<void> {
    const cleanups = [...this.cleanups].reverse();
    this.cleanups.length = 0;
    this.initializers.length = 0;
    this.moduleNames.clear();
    this.authenticator = undefined;
    this.initialized = false;
    // Stop producers before their downstream notification/storage modules.
    const errors: unknown[] = [];
    for (const cleanup of cleanups) {
      try { await cleanup(); }
      catch (error) { errors.push(error); }
    }
    if (errors.length > 0) throw new AggregateError(errors, "one or more modules failed to stop");
  }
}
