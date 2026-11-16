import type { DingTalkMcpSessionConfig } from "./config.js";
import { fetchEndpoint, type McpEndpoint } from "./client.js";
import { DingTalkMcpSessionError, EncryptedSessionStore, type SessionStore } from "./session.js";

export class DingTalkMcpSessionService {
  private pending?: Promise<McpEndpoint>;
  private readonly abort = new AbortController();
  private state: "idle" | "checking" | "ready" | DingTalkMcpSessionError["code"] = "idle";
  private checkedAt?: string;
  private lastSuccessAt?: string;

  constructor(private readonly config: DingTalkMcpSessionConfig,
    private readonly store: SessionStore = new EncryptedSessionStore(config), private readonly request: typeof fetch = fetch) {}

  status() {
    return { enabled: true, instanceId: this.config.instanceId, state: this.state,
      checkedAt: this.checkedAt, lastSuccessAt: this.lastSuccessAt };
  }

  refresh(): Promise<McpEndpoint> {
    if (this.abort.signal.aborted) return Promise.reject(new DingTalkMcpSessionError("stopped"));
    if (this.pending) return this.pending;
    this.state = "checking";
    const operation = async () => {
      try {
        const cookies = await this.store.read();
        this.abort.signal.throwIfAborted();
        const endpoint = await fetchEndpoint(this.config.instanceId, cookies, this.abort.signal, this.request);
        this.abort.signal.throwIfAborted();
        this.state = "ready";
        this.lastSuccessAt = endpoint.checkedAt;
        return endpoint;
      } catch (error) {
        const failure = this.abort.signal.aborted ? new DingTalkMcpSessionError("stopped")
          : error instanceof DingTalkMcpSessionError ? error : new DingTalkMcpSessionError("session_unavailable");
        this.state = failure.code;
        throw failure;
      } finally { this.checkedAt = new Date().toISOString(); this.pending = undefined; }
    };
    this.pending = operation();
    return this.pending;
  }

  async close(): Promise<void> {
    this.abort.abort();
    await this.pending?.catch(() => undefined);
    this.state = "stopped";
  }
}
