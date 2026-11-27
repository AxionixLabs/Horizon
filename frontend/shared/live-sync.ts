export type SyncState = "connecting" | "live" | "polling" | "offline" | "paused" | "retrying";
export interface SyncEvents { open(): void; change(): void; error(): void; heartbeat(): void }
export interface SyncHost {
  active(): boolean;
  online(): boolean;
  now(): number;
  later(callback: () => void, milliseconds: number): () => void;
  listen(callback: () => void): () => void;
}
export const browserSyncHost: SyncHost = {
  active: () => document.visibilityState === "visible",
  online: () => navigator.onLine,
  now: () => Date.now(),
  later(callback, milliseconds) { const timer = window.setTimeout(callback, milliseconds); return () => window.clearTimeout(timer); },
  listen(callback) {
    window.addEventListener("focus", callback); window.addEventListener("online", callback); window.addEventListener("offline", callback);
    document.addEventListener("visibilitychange", callback);
    return () => { window.removeEventListener("focus", callback); window.removeEventListener("online", callback); window.removeEventListener("offline", callback); document.removeEventListener("visibilitychange", callback); };
  },
};

/** A resource's single scheduler, independent of React, transport and draft state. */
export function startLiveSync(options: {
  refresh(): Promise<unknown>;
  paused(): boolean;
  subscribeReady(callback: () => void): () => void;
  status(value: SyncState): void;
  connect?(events: SyncEvents): () => void;
  host?: SyncHost;
}) {
  const host = options.host ?? browserSyncHost;
  let stopped = false, running = false, requested = false, live = false, deferred = false;
  let failures = 0, retryAt = 0, lastSignal = 0, lastRead = -Infinity;
  let cancelTimer: (() => void) | undefined, closeStream: (() => void) | undefined;
  const available = () => !stopped && host.active() && host.online();
  const disconnect = () => { closeStream?.(); closeStream = undefined; live = false; };
  const schedule = (delay: number) => { cancelTimer?.(); if (available()) cancelTimer = host.later(tick, delay); };
  const read = async () => {
    if (!available()) return;
    if (options.paused()) { deferred = true; return; }
    if (running) { requested = true; return; }
    running = true; requested = false; deferred = false;
    try {
      await options.refresh(); failures = 0; lastRead = host.now();
      if (options.paused()) deferred = true;
      if (available()) options.status(live ? "live" : "polling");
    } catch {
      failures++; if (available()) options.status("retrying");
    } finally {
      running = false;
      if (stopped) return;
      const delay = requested ? 250 : failures ? Math.min(60000, 15000 * 2 ** Math.min(failures - 1, 2)) : live ? 60000 : 15000;
      schedule(delay);
    }
  };
  const connect = () => {
    if (!options.connect || closeStream || host.now() < retryAt) return;
    lastSignal = host.now();
    try { closeStream = options.connect({
      open() { if (!available()) return; cancelTimer?.(); live = true; lastSignal = host.now(); options.status("live"); void read(); },
      change() { if (!available()) return; lastSignal = host.now(); requested = true; if (!running) schedule(250); },
      heartbeat() { lastSignal = host.now(); },
      error() { if (stopped) return; disconnect(); retryAt = host.now() + 15000; if (available()) { options.status("polling"); schedule(requested || lastRead === -Infinity ? 0 : 15000); } },
    }); } catch { retryAt = host.now() + 15000; options.status("polling"); }
  };
  function tick() {
    if (!available()) return;
    if (closeStream && host.now() - lastSignal > 45000) { disconnect(); retryAt = host.now() + 15000; }
    connect();
    if (options.paused()) { deferred = true; schedule(1000); return; }
    void read();
  }
  const resume = () => {
    cancelTimer?.();
    if (!available()) { disconnect(); options.status(host.online() ? "paused" : "offline"); return; }
    connect();
    // Focus and visibility events often arrive together. Coalesce them without missing wake-up reads.
    if (requested) schedule(0);
    else if (lastRead === -Infinity && closeStream) schedule(500);
    else if (host.now() - lastRead > 500) schedule(0); else schedule(live ? 60000 : 15000);
  };
  const unlisten = host.listen(resume), unsubscribe = options.subscribeReady(() => { if (available() && deferred) schedule(0); });
  options.status("connecting"); resume();
  return () => { stopped = true; cancelTimer?.(); disconnect(); unlisten(); unsubscribe(); };
}
