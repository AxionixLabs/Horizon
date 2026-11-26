import { useCallback, useEffect, useRef, useState } from "react";
import type { ReleaseCandidate, SoftwareTarget } from "../../../src/release-testing/types.js";
import type { TestReport } from "../../../src/test-reports/types.js";
import { platformLabel } from "../../../src/release-testing/catalog.js";
import { useAuth } from "../../app/auth.js";
import { requestJson } from "../../shared/api.js";
import { PlatformIcon } from "../../shared/BrandIcon.js";
import { DetailSection } from "./TaskDetailLayout.js";
import { TaskReportAction, type ReportEntryState } from "./TaskReportAction.js";

export function TaskReportOverview({ task, targets, canGenerate, disabled, unsaved, onRefresh, onBusy, onEntryChange }: {
  task: ReleaseCandidate;
  targets: SoftwareTarget[];
  canGenerate: boolean;
  disabled: boolean;
  unsaved: boolean;
  onRefresh: () => Promise<unknown>;
  onBusy: (value: boolean) => void;
  onEntryChange: (value: ReportEntryState) => void;
}) {
  const { permissions } = useAuth();
  const canRead = permissions.includes("report:read");
  const canSign = permissions.includes("report:sign");
  const [reports, setReports] = useState<TestReport[]>([]), [selected, setSelected] = useState<string[]>([]);
  const [loading, setLoading] = useState(true), [busy, setBusy] = useState(false), [error, setError] = useState("");
  const [readError, setReadError] = useState("");
  const pending = useRef(false), revision = useRef(0), mounted = useRef(false);
  const refreshRef = useRef(onRefresh);
  refreshRef.current = onRefresh;
  const targetKey = targets.map(target => target.id).join(",");
  const ready = targets.filter(target => task.targetProgress?.[target.id]?.currentProgress === "release-flow" && task.targetProgress[target.id]!.releaseState === "pending-signature");
  const readyKey = ready.map(target => target.id).join(",");
  const available = canRead && !loading && (reports.length > 0 || (canGenerate && ready.length > 0 && !readError));
  const actionable = available && !readError && ((canGenerate && ready.some(target => !reports.some(report => !report.signingBlockedReason && report.targetIds?.includes(target.id))))
    || (canSign && reports.some(report => !report.signingBlockedReason && report.approvalState !== "signed")));
  useEffect(() => {
    onEntryChange({ available, actionable });
  }, [available, actionable, onEntryChange]);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; revision.current++; onEntryChange({ available: false, actionable: false }); };
  }, [onEntryChange]);
  const reload = useCallback(async (afterGeneration = false) => {
    if (!canRead || (pending.current && !afterGeneration)) return;
    const current = ++revision.current;
    try {
      const values = await Promise.all(targets.map(target => requestJson<TestReport | null>(`/api/v1/test-reports?candidateId=${encodeURIComponent(task.id)}&targetId=${encodeURIComponent(target.id)}`)));
      if (current !== revision.current) return;
      const next = [...new Map(values.filter((value): value is TestReport => Boolean(value)).map(report => [report.id, report])).values()];
      setReports(previous => JSON.stringify(previous) === JSON.stringify(next) ? previous : next);
      setReadError("");
      return next;
    } catch (cause) { if (current === revision.current) setReadError(cause instanceof Error ? cause.message : "报告暂时无法读取"); }
    finally { if (current === revision.current) setLoading(false); }
  }, [task.id, targetKey, canRead]);
  useEffect(() => { void reload(); }, [reload, task.updatedAt]);
  useEffect(() => { setSelected(current => current.filter(id => ready.some(target => target.id === id))); }, [readyKey]);
  useEffect(() => {
    const refresh = () => { if (!pending.current) { void reload(); void refreshRef.current().catch(() => { if (mounted.current) setError("任务状态暂时无法刷新"); }); } };
    const timer = window.setInterval(() => { if (document.visibilityState === "visible") refresh(); }, 15000);
    window.addEventListener("focus", refresh);
    return () => { window.clearInterval(timer); window.removeEventListener("focus", refresh); };
  }, [reload]);
  const generate = async () => {
    if (pending.current || disabled || !canGenerate || loading) return;
    if (readError) { setLoading(true); await reload(); return; }
    if (!selected.length) return;
    const previousIds = new Set(reports.map(report => report.id));
    pending.current = true; setBusy(true); onBusy(true); setError(""); revision.current++;
    try {
      const report = await requestJson<TestReport>("/api/v1/test-reports", { method: "POST", body: JSON.stringify({ candidateId: task.id, targetIds: selected }) }, 60000);
      if (!mounted.current) return;
      setReports(current => [report, ...current.filter(value => value.id !== report.id && value.targetIds?.some(id => !report.targetIds?.includes(id)))]);
      await reload(true);
    } catch (cause) {
      if (!mounted.current) return;
      // A lost response is reconciled by reading, never by sending another generation request.
      const saved = await reload(true);
      if (!mounted.current) return;
      const recovered = saved?.some(report => !previousIds.has(report.id) && !report.signingBlockedReason
        && report.targetIds?.length === selected.length && selected.every(id => report.targetIds?.includes(id)));
      if (!recovered) setError(cause instanceof Error ? cause.message : "生成结果暂不可用，请重试");
    }
    finally { pending.current = false; if (mounted.current) { setBusy(false); onBusy(false); } }
  };
  if (!canRead) return null;
  const hasSelectedReport = reports.some(report => report.targetIds?.some(id => selected.includes(id)));
  const generationDisabled = disabled || busy || loading || (!readError && !selected.length);
  const generationLabel = busy ? "正在生成报告" : loading ? "正在读取报告" : readError ? "重新读取报告" : error ? "重试生成" : hasSelectedReport ? "重新生成报告" : "生成测试报告";
  const generationTitle = unsaved ? "请先保存修改并上传或移除待上传附件" : readError || (!selected.length ? "请选择至少一个待签发平台" : "生成所选平台的测试报告");
  return <DetailSection className="task-report-overview" id="task-report-overview" title="测试报告" label="任务测试报告" busy={loading || busy}>
    <p>报告只覆盖所选平台；签发后仅放行该范围内的平台。</p>
    {canGenerate && ready.length > 0 && <fieldset disabled={disabled || busy || loading}><legend>选择报告平台</legend>
      <div className="task-report-scope-options">{ready.map(target => <label key={target.id}><input type="checkbox" checked={selected.includes(target.id)} onChange={event => setSelected(current => event.target.checked ? [...current, target.id] : current.filter(id => id !== target.id))} /><PlatformIcon platform={target.platform} /><span>{platformLabel(target.platform)}</span></label>)}</div>
      <TaskReportAction id="generate-scoped-report" label={generationLabel} disabled={generationDisabled} busy={busy || loading}
        actionable={!generationDisabled} title={generationTitle} onClick={() => void generate()} />
    </fieldset>}
    <div className="task-report-feedback" role="status" aria-live="polite" data-error={Boolean(readError || error)} title={readError || error}>
      {readError || error || (busy ? "正在整理所选平台的测试内容，请稍候" : unsaved ? "保存修改并处理待上传附件后即可生成" : "生成后可在新标签页核对并签发报告")}
    </div>
    <div className="task-report-overview-list">
      {!reports.length && <p className="task-report-empty">{loading ? "正在读取报告…" : "还没有报告，平台完成内测后可生成"}</p>}
      {reports.map(report => <a key={report.id} className={`task-report-reminder${canSign && !report.signingBlockedReason && report.approvalState !== "signed" ? " is-actionable" : ""}`} href={`/api/v1/test-reports/${encodeURIComponent(report.id)}/page`} target="_blank" rel="noopener noreferrer">
      <strong>{report.model.platformResults.map(platform => platformLabel(platform.platform)).join(" · ")}{report.version ? ` · 第 ${report.version} 版` : ""}</strong><span title={report.returnReview?.reason}>{report.approvalState === "returned" ? "已打回" : report.signingBlockedReason ? "需复核" : report.approvalState === "signed" ? "已签发" : "待签发"}</span><span>{report.approvalState === "returned" ? "查看修订原因" : canSign && !report.signingBlockedReason && report.approvalState !== "signed" ? "前往签发" : "查看报告"}</span>
    </a>)}</div>
  </DetailSection>;
}
