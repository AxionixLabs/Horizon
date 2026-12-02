import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { ReportInbox, ReportInboxEntry } from "../../../src/test-reports/types.js";
import type { WorkflowBoard } from "../../../src/release-testing/types.js";
import { TARGET_PLATFORM_IDS } from "../../../src/release-testing/catalog.js";
import { useAuth } from "../../app/auth.js";
import { ApiError, requestJson } from "../../shared/api.js";
import { startLiveSync } from "../../shared/live-sync.js";
import { subscribeWrites } from "../../shared/request-activity.js";
import { reconcile } from "../../shared/reconcile.js";

interface InboxState { data?: ReportInbox; error: boolean; loading: boolean }
interface InboxContext extends InboxState {
  canReview: boolean;
  byTask: ReadonlyMap<string, ReportInboxEntry[]>;
  refresh(): void;
}
const emptyTasks = new Map<string, ReportInboxEntry[]>();
const Inbox = createContext<InboxContext>({ error: false, loading: false, canReview: false, byTask: emptyTasks, refresh() {} });
export const useReportInbox = () => useContext(Inbox);

function parseInbox(value: unknown): ReportInbox {
  const record = (item: unknown): item is Record<string, unknown> => Boolean(item && typeof item === "object" && !Array.isArray(item));
  if (!record(value) || !Array.isArray(value.items) || !value.items.every(item => record(item)
    && ["id", "candidateId", "projectId", "projectName", "taskTitle", "generatedAt"].every(key => typeof item[key] === "string")
    && /^[A-Za-z0-9_-]{8,128}$/.test(String(item.id))
    && (item.candidateIds === undefined || (Array.isArray(item.candidateIds) && item.candidateIds.every(id => typeof id === "string")))
    && typeof item.canSign === "boolean" && ["draft", "pending-signature", "signed", "returned", "invalid"].includes(String(item.state))
    && Array.isArray(item.platforms) && item.platforms.every(platform => TARGET_PLATFORM_IDS.includes(platform))
    && ["requestedAt", "requestedBy", "signedAt"].every(key => item[key] === undefined || typeof item[key] === "string")
    && (item.version === undefined || (Number.isSafeInteger(item.version) && Number(item.version) > 0)))) {
    throw new ApiError("签发夹数据不完整");
  }
  return value as unknown as ReportInbox;
}

/** One resource for all cards; preserves the last good snapshot on read failures. */
export function ReportInboxProvider({ board, children }: { board?: WorkflowBoard; children: ReactNode }) {
  const { user, permissions } = useAuth();
  const enabled = permissions.includes("report:read");
  const canReview = enabled && permissions.includes("report:sign") && Boolean(user?.roles.some(role => role === "admin" || role === "super_admin"));
  const [state, setState] = useState<InboxState>({ error: false, loading: true });
  const refresh = useRef(() => {});
  useEffect(() => {
    if (!enabled) { setState({ error: false, loading: false }); return; }
    const controller = new AbortController();
    let pending: Promise<void> | undefined, again = false;
    const read = (): Promise<void> => {
      if (pending) return pending;
      setState(current => ({ ...current, loading: true }));
      pending = requestJson<unknown>("/api/v1/test-reports/inbox", { signal: controller.signal }).then(parseInbox).then(data => {
        if (!controller.signal.aborted) setState(current => ({ data: reconcile(current.data, data), error: false, loading: false }));
      }).catch(error => {
        if (!controller.signal.aborted) setState(current => ({ ...current, error: true, loading: false }));
        throw error;
      }).finally(() => {
        pending = undefined;
        if (again && !controller.signal.aborted) { again = false; void read().catch(() => {}); }
      });
      return pending;
    };
    refresh.current = () => { if (pending) again = true; else void read().catch(() => {}); };
    const stop = startLiveSync({ refresh: read, paused: () => false, subscribeReady: () => () => {}, status() {} });
    const unsubscribe = subscribeWrites(active => { if (!active) refresh.current(); });
    return () => { refresh.current = () => {}; stop(); unsubscribe(); controller.abort(); };
  }, [enabled, canReview]);
  // Board SSE already observes report workflow commits; reuse it instead of opening another stream.
  useEffect(() => { refresh.current(); }, [board?.candidates]);
  const byTask = useMemo(() => {
    const groups = new Map<string, ReportInboxEntry[]>();
    for (const report of state.data?.items ?? []) {
      for (const candidateId of report.candidateIds ?? [report.candidateId]) {
        const items = groups.get(candidateId) ?? [];
        items.push(report); groups.set(candidateId, items);
      }
    }
    return groups;
  }, [state.data]);
  return <Inbox.Provider value={{ ...state, canReview, byTask, refresh: () => refresh.current() }}>{children}</Inbox.Provider>;
}
