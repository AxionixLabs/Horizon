import { useEffect, useRef, useState } from "react";
import type { ReportTaskWorkspace } from "../../../src/test-reports/types.js";
import { useAuth } from "../../app/auth.js";
import { requestJson } from "../../shared/api.js";
import type { ReportEntryState } from "./TaskReportAction.js";

/** The fixed header entry owns no report content; generation lives in its own page. */
export function useTaskReportEntry(taskId: string, updatedAt: string | undefined, onRefresh: () => Promise<unknown>): ReportEntryState {
  const { permissions } = useAuth();
  const canRead = permissions.includes("report:read"), canSign = permissions.includes("report:sign");
  const [entry, setEntry] = useState<ReportEntryState>({ available: false, actionable: false });
  const refreshRef = useRef(onRefresh); refreshRef.current = onRefresh;
  useEffect(() => {
    if (!canRead) { setEntry({ available: false, actionable: false }); return; }
    const controller = new AbortController();
    let reading = false;
    const read = async () => {
      if (reading) return;
      reading = true;
      try {
        const data = await requestJson<ReportTaskWorkspace>(`/api/v1/test-reports/workspace/data?candidateId=${encodeURIComponent(taskId)}`, { signal: controller.signal });
        if (controller.signal.aborted) return;
        const reports = data.reports.filter(report => !report.deletedAt);
        const ready = data.targets.filter(target => target.ready);
        setEntry({ available: reports.length > 0 || (data.canGenerate && ready.length > 0),
          actionable: (data.canGenerate && ready.some(target => !reports.some(report => report.isCurrent && !report.blockedReason && report.targetIds.includes(target.id))))
            || (canSign && reports.some(report => report.isCurrent && !report.blockedReason && report.approvalState === "pending-signature")) });
      } catch { if (!controller.signal.aborted) setEntry({ available: false, actionable: false }); }
      finally { reading = false; }
    };
    const refresh = () => { if (document.visibilityState === "visible") { void read(); void refreshRef.current().catch(() => undefined); } };
    void read();
    window.addEventListener("focus", refresh);
    const timer = window.setInterval(refresh, 15000);
    return () => { controller.abort(); window.clearInterval(timer); window.removeEventListener("focus", refresh); };
  }, [taskId, updatedAt, canRead, canSign]);
  return entry;
}
