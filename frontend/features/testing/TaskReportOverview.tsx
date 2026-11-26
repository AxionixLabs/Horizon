import { useEffect, useRef, useState } from "react";
import type { ReleaseCandidate, SoftwareTarget } from "../../../src/release-testing/types.js";
import type { TestReport } from "../../../src/test-reports/types.js";
import { platformLabel } from "../../../src/release-testing/catalog.js";
import { useAuth } from "../../app/auth.js";
import { requestJson } from "../../shared/api.js";
import { PlatformIcon } from "../../shared/BrandIcon.js";

export function TaskReportOverview({ task, targets, disabled, onRefresh, onBusy }: {
  task: ReleaseCandidate;
  targets: SoftwareTarget[];
  disabled: boolean;
  onRefresh: () => Promise<unknown>;
  onBusy: (value: boolean) => void;
}) {
  const { permissions } = useAuth();
  const canRead = permissions.includes("report:read"), canGenerate = permissions.includes("report:generate");
  const [reports, setReports] = useState<TestReport[]>([]), [selected, setSelected] = useState<string[]>([]);
  const [loading, setLoading] = useState(true), [busy, setBusy] = useState(false), [error, setError] = useState("");
  const pending = useRef(false), revision = useRef(0);
  const ready = targets.filter(target => task.targetProgress?.[target.id]?.currentProgress === "release-flow" && task.targetProgress[target.id]!.releaseState === "pending-signature");
  const readyKey = ready.map(target => target.id).join(",");
  const reload = async (afterGeneration = false) => {
    if (!canRead || (pending.current && !afterGeneration)) return;
    const current = ++revision.current;
    try {
      const values = await Promise.all(targets.map(target => requestJson<TestReport | null>(`/api/v1/test-reports?candidateId=${encodeURIComponent(task.id)}&targetId=${encodeURIComponent(target.id)}`)));
      if (current !== revision.current) return;
      setReports([...new Map(values.filter((value): value is TestReport => Boolean(value)).map(report => [report.id, report])).values()]);
      setError("");
    } catch (cause) { if (current === revision.current) setError(cause instanceof Error ? cause.message : "报告暂时无法读取"); }
    finally { if (current === revision.current) setLoading(false); }
  };
  useEffect(() => { void reload(); return () => { revision.current++; }; }, [task.id, task.updatedAt, canRead]);
  useEffect(() => { setSelected(current => current.filter(id => ready.some(target => target.id === id))); }, [readyKey]);
  useEffect(() => {
    const refresh = () => { if (!pending.current) { void reload(); void onRefresh().catch(() => setError("任务状态暂时无法刷新")); } };
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [task.id, task.updatedAt, canRead]);
  const generate = async () => {
    if (pending.current || disabled || !canGenerate || !selected.length || error || loading) return;
    pending.current = true; setBusy(true); onBusy(true); setError(""); revision.current++;
    try {
      const report = await requestJson<TestReport>("/api/v1/test-reports", { method: "POST", body: JSON.stringify({ candidateId: task.id, targetIds: selected }) }, 60000);
      setReports(current => [report, ...current.filter(value => value.id !== report.id && value.targetIds?.some(id => !report.targetIds?.includes(id)))]);
      await reload(true);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "生成结果暂不可用，请重新读取确认后再操作"); }
    finally { pending.current = false; setBusy(false); onBusy(false); }
  };
  if (!canRead) return null;
  return <section className="task-report-overview" id="task-report-overview" aria-label="任务报告汇总" aria-busy={loading || busy}>
    <div className="task-report-overview-head"><h3>报告汇总</h3><button className="detail-button" type="button" disabled={busy} onClick={() => void reload()}>重新读取报告</button></div>
    <p>报告只覆盖所选平台；签发后仅放行该范围内的平台。</p>
    {canGenerate && ready.length > 0 && <fieldset disabled={disabled || busy || loading}><legend>选择报告平台</legend>
      <div className="task-report-scope-options">{ready.map(target => <label key={target.id}><input type="checkbox" checked={selected.includes(target.id)} onChange={event => setSelected(current => event.target.checked ? [...current, target.id] : current.filter(id => id !== target.id))} /><PlatformIcon platform={target.platform} /><span>{platformLabel(target.platform)}</span></label>)}</div>
      <button className="detail-button" id="generate-scoped-report" type="button" disabled={!selected.length || Boolean(error)} onClick={() => void generate()}>{busy ? "正在生成报告" : "生成所选平台报告"}</button>
    </fieldset>}
    {error && <p role="alert">{error}</p>}
    {!reports.length && <p>{loading ? "正在读取报告…" : "还没有报告，平台完成内测后可生成"}</p>}
    <div className="task-report-overview-list">{reports.map(report => <a key={report.id} href={`/api/v1/test-reports/${encodeURIComponent(report.id)}/page`} target="_blank" rel="noopener noreferrer">
      <strong>{report.model.platformResults.map(platform => platformLabel(platform.platform)).join(" · ")}</strong><span>{report.signingBlockedReason ? "需复核" : report.approvalState === "signed" ? "已签发" : "待签发"}</span><span>查看报告 ↗</span>
    </a>)}</div>
  </section>;
}
