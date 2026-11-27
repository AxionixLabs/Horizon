/** Ephemeral invalidations, not business events. Readers always reload authoritative data. */
export class InvalidationFeed {
  private readonly listeners = new Set<() => void>();
  private readonly closers = new Set<() => void>();

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener); return () => { this.listeners.delete(listener); };
  }
  invalidate(): void {
    for (const listener of this.listeners) {
      try { listener(); } catch { /* A failed reader must not reject an already committed write. Polling repairs missed signals. */ }
    }
  }
  close(): void { for (const close of this.closers) close(); }

  async *stream(signal?: AbortSignal, heartbeatMs = 10000): AsyncGenerator<string> {
    let changed = false, heartbeat = false, closed = signal?.aborted ?? false;
    let wake: (() => void) | undefined;
    const close = () => { closed = true; wake?.(); };
    const unsubscribe = this.subscribe(() => { changed = true; wake?.(); });
    const timer = setInterval(() => { heartbeat = true; wake?.(); }, heartbeatMs);
    timer.unref(); this.closers.add(close); signal?.addEventListener("abort", close, { once: true });
    try {
      if (closed) return;
      yield "event: ready\ndata: {}\n\n";
      while (!closed) {
        if (!changed && !heartbeat) await new Promise<void>(resolve => { wake = resolve; });
        wake = undefined;
        if (closed) break;
        const event = changed ? "change" : "heartbeat";
        changed = false; heartbeat = false;
        yield `event: ${event}\ndata: {}\n\n`;
      }
    } finally { clearInterval(timer); unsubscribe(); this.closers.delete(close); signal?.removeEventListener("abort", close); }
  }
}
