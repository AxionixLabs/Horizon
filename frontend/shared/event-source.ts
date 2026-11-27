import type { SyncEvents } from "./live-sync.js";

/** Same-origin session cookies; no credentials in URLs or application events. */
export function connectEventSource(path: string, events: SyncEvents): () => void {
  const source = new EventSource(path);
  source.addEventListener("ready", events.open);
  source.addEventListener("change", events.change);
  source.addEventListener("heartbeat", events.heartbeat);
  source.addEventListener("error", events.error);
  return () => {
    source.removeEventListener("ready", events.open); source.removeEventListener("change", events.change);
    source.removeEventListener("heartbeat", events.heartbeat); source.removeEventListener("error", events.error); source.close();
  };
}
