import { useAuth } from "../../app/auth.js";
import { useEffect, useRef, useState } from "react";
import type { ReleaseCandidate } from "../../../src/release-testing/types.js";
import type { TestReport, TestReportSignature } from "../../../src/test-reports/types.js";
import { requestJson } from "../../shared/api.js";

interface Props {
  task: ReleaseCandidate;
  disabled: boolean;
  onBusyChange: (busy: boolean) => void;
  onOpen: (reportId: string) => void;
  onUpdated: () => Promise<void>;
}

function signatureLabel(signature: TestReportSignature): string {
  return `${signature.displayName} · ${signature.role === "super_admin" ? "超管" : "管理员"}`;
}

export function TaskReportPanel({ task, disabled, onBusyChange, onOpen, onUpdated }: Props) {
  const [report, setReport] = useState<TestReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [generating, setGenerating] = useState(false);
  const [signing, setSigning] = useState(false);
  const [showSignoff, setShowSignoff] = useState(false);
  const [showCelebration, setShowCelebration] = useState(false);
  const pending = useRef(false);
  const { permissions, user } = useAuth();
  const canGenerate = permissions.includes("report:generate");
  const canSign = permissions.includes("report:sign");
  const [error, setError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setReport(null);
    setError("");
    requestJson<TestReport | null>(`/api/v1/test-reports?candidateId=${encodeURIComponent(task.id)}`, { signal: controller.signal })
      .then(setReport)
      .catch(cause => { if (!controller.signal.aborted) setError(cause instanceof Error ? `读取报告状态失败：${cause.message}` : "读取报告状态失败"); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [task.id]);

  const signatures = report?.signatures ?? [];
  const signed = report?.approvalState === "signed";
  const hasAdmin = signatures.some(signature => signature.role === "admin");
  const hasSuperAdmin = signatures.some(signature => signature.role === "super_admin");
  const approvalLabel = !report ? "待生成" : signed ? "已签发" : hasAdmin ? "待超管签发" : hasSuperAdmin ? "待管理员签发" : "待双签";

  const generate = async () => {
    if (!canGenerate || disabled || loading || pending.current) return;
    pending.current = true;
    setGenerating(true);
    onBusyChange(true);
    setError("");
    try {
      const generated = await requestJson<TestReport>("/api/v1/test-reports", {
        method: "POST", body: JSON.stringify({ candidateId: task.id }),
      }, 60000);
      setReport(generated);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "报告生成失败，请重试");
    } finally {
      pending.current = false;
      setGenerating(false);
      onBusyChange(false);
    }
  };

  const sign = async () => {
    if (!canSign || !report || signing || disabled || signed) return;
    setSigning(true);
    onBusyChange(true);
    setError("");
    try {
      const next = await requestJson<TestReport>(`/api/v1/test-reports/${encodeURIComponent(report.id)}/sign`, { method: "POST" });
      setReport(next);
      setShowSignoff(false);
      if (next.approvalState === "signed") setShowCelebration(true);
      await onUpdated();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "签发失败，请重试");
    } finally {
      setSigning(false);
      onBusyChange(false);
    }
  };

  return <>
    <section className="detail-report" aria-labelledby="task-report-title" aria-busy={loading || generating || signing}>
      <div className="detail-report-heading"><h3 id="task-report-title">测试报告</h3><span className={`detail-report-state${signed ? " is-signed" : ""}`}>{generating ? "生成中…" : loading ? "读取中…" : approvalLabel}</span></div>
      <p>{signed ? "报告已完成双签，当前任务进入待发布。" : "所有平台的内测结果将冻结在同一份报告中。"}</p>
      {report && <div className="detail-report-signatures" aria-label="报告签发状态">
        {["admin", "super_admin"].map(role => {
          const signature = signatures.find(item => item.role === role);
          return <div className={`detail-report-signature${signature ? " is-complete" : ""}`} key={role}><span className="detail-report-signature-mark" aria-hidden="true">{signature ? "✓" : "·"}</span><div><strong>{role === "super_admin" ? "超管签发" : "管理员签发"}</strong><small>{signature ? signatureLabel(signature) : "等待签发"}</small></div></div>;
        })}
      </div>}
      {report && <p>生成于 {new Date(report.generatedAt).toLocaleString("zh-CN", { hour12: false })} · 报告指纹 {report.fingerprint.slice(0, 10)}</p>}
      <div className="detail-report-actions">
        {report && <button className="detail-button" type="button" disabled={generating || signing} onClick={() => onOpen(report.id)}>查看报告</button>}
        {!report && <button id="generate-test-report" className="detail-button primary" type="button" disabled={!canGenerate || disabled || loading || generating} title={canGenerate ? undefined : "当前账号没有生成报告权限"} onClick={() => void generate()}>{generating ? "正在生成报告…" : "生成测试报告"}</button>}
        {report && !signed && <button id="sign-test-report" className="detail-button primary" type="button" disabled={!canSign || disabled || loading || generating || signing || (!user?.roles.includes("admin") && !user?.roles.includes("super_admin"))} title={canSign ? undefined : "只有管理员和超管可以签发"} onClick={() => setShowSignoff(true)}>{signing ? "签发中…" : "签发测试报告"}</button>}
      </div>
      {!!error && <p className="detail-report-error" role="alert">{error}</p>}
    </section>
    {showSignoff && report && <div className="report-signoff-backdrop" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) setShowSignoff(false); }}>
      <section className="report-signoff-dialog" role="dialog" aria-modal="true" aria-labelledby="report-signoff-title">
        <div className="report-signoff-emblem" aria-hidden="true"><span>✓</span></div>
        <p className="report-signoff-kicker">发布流程 / 报告签发</p>
        <h3 id="report-signoff-title">签发测试报告</h3>
        <p>这份报告包含当前任务的全部适配平台，签发后将进入待发布。</p>
        <div className="report-signoff-proof"><span>报告指纹</span><strong>{report.fingerprint.slice(0, 16)}</strong></div>
        <div className="report-signoff-actions"><button className="detail-button" type="button" disabled={signing} onClick={() => setShowSignoff(false)}>取消</button><button className="detail-button primary" type="button" disabled={signing} onClick={() => void sign()}>{signing ? "确认签发中…" : "确认签发"}</button></div>
      </section>
    </div>}
    {showCelebration && report && <div className="report-seal-backdrop" role="dialog" aria-modal="true" aria-labelledby="report-seal-title">
      <section className="report-seal-dialog">
        <div className="report-seal-ring" aria-hidden="true"><span>双签<br />完成</span></div>
        <p className="report-signoff-kicker">发布流程 / 双签完成</p>
        <h3 id="report-seal-title">报告已签发</h3>
        <p>任务已进入待发布，发布完成后再确认已上线。</p>
        <button className="detail-button primary" type="button" onClick={() => setShowCelebration(false)}>知道了</button>
      </section>
    </div>}
  </>;
}
