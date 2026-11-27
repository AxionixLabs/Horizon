import { useEffect, useState } from "react";
import { startLiveSync, type SyncState } from "../../shared/live-sync.js";
import type { BoardStore } from "./board-store.js";
import { subscribeWrites } from "../../shared/request-activity.js";
import { connectEventSource } from "../../shared/event-source.js";

export function useBoardSync(store: BoardStore, enabled: boolean) {
  const [state, setState] = useState<SyncState>("connecting");
  useEffect(() => {
    if (!enabled) return;
    let release: (() => void) | undefined, timer: ReturnType<typeof setTimeout> | undefined;
    const unsubscribe = subscribeWrites(active => {
      clearTimeout(timer);
      if (active) release ??= store.holdUpdates();
      else timer = setTimeout(() => { release?.(); release = undefined; }, 0);
    });
    const stop = startLiveSync({ refresh: () => store.refresh({ background: true, automatic: true }),
      paused: store.isPaused, subscribeReady: store.subscribeActivity, status: setState,
      ...(typeof EventSource === "undefined" ? {} : { connect: events => connectEventSource("/api/v1/management/events", events) }) });
    return () => { stop(); unsubscribe(); clearTimeout(timer); release?.(); };
  }, [store, enabled]);
  return state;
}
