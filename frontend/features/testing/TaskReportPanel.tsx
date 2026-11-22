import { useEffect, useRef, useState } from "react";
import type { ReleaseCandidate } from "../../../src/release-testing/types.js";
import type { TestReport } from "../../../src/test-reports/types.js";
import { ApiError, requestJson } from "../../shared/api.js";

interface Props {
  task: ReleaseCandidate;
  disabled: boolean;
  onBusyChange: (busy: boolean) => void;
  onOpen: (reportId: string) => void;
}

export function TaskReportPanel({ task, disabled, onBusyChange, onOpen }: Props) {
  const [report, setReport] = useState<TestReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [generating, setGenerating] = useState(false);
  const pending = useRef(false);
  const [needsAuthorization, setNeedsAuthorization] = useState(false);
  const [token, setToken] = useState("");
  const [error, setError] = useState("");
  const tokenInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setReport(null);
    requestJson<TestReport | null>(`/api/v1/test-reports?candidateId=${encodeURIComponent(task.id)}`, { signal: controller.signal })
      .then(setReport)
      .catch(cause => { if (!controller.signal.aborted) setError(cause instanceof Error ? `读取上次报告失败：${cause.message}` : "读取上次报告失败"); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [task.id]);

  useEffect(() => { if (needsAuthorization) tokenInput.current?.focus(); }, [needsAuthorization]);

  const generate = async () => {
    if (disabled || loading || pending.current || (needsAuthorization && !token.trim())) return;
    pending.current = true;
    setGenerating(true);
    onBusyChange(true);
    setError("");
    const credential = token.trim();
    setToken("");
    try {
      const generated = await requestJson<TestReport>("/api/v1/test-reports", {
        method: "POST", body: JSON.stringify({ candidateId: task.id }),
        ...(credential ? { headers: { authorization: `Bearer ${credential}` } } : {}),
      }, 60000);
      setReport(generated);
      setNeedsAuthorization(false);
      onOpen(generated.id);
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 401) {
        setNeedsAuthorization(true);
        if (credential) { setError("管理员令牌无效，请重新输入"); tokenInput.current?.focus(); }
      } else {
        setNeedsAuthorization(false);
        setError(cause instanceof ApiError && cause.message === "Management API is not configured"
          ? "尚未配置报告生成权限，请联系管理员"
          : cause instanceof Error ? cause.message : "报告生成失败，请重试");
      }
    } finally {
      pending.current = false;
      setGenerating(false);
      onBusyChange(false);
    }
  };

  return <section className="detail-report" aria-labelledby="task-report-title" aria-busy={loading || generating}>
    <div className="detail-report-heading"><h3 id="task-report-title">测试报告</h3><span>{generating ? "生成中…" : loading ? "读取中…" : report ? "已保存快照" : "待生成"}</span></div>
    <p>按已配置的报告规则和禅道缺陷快照生成。需求附件、测试计划及设置页兼容矩阵尚未纳入。</p>
    {report && <p>上次生成：{new Date(report.generatedAt).toLocaleString("zh-CN", { hour12: false })}。任务变化后需重新生成。</p>}
    {needsAuthorization ? <form className="detail-report-auth" onSubmit={event => { event.preventDefault(); void generate(); }}>
      <label htmlFor="report-admin-token">生成报告需要管理员验证<input id="report-admin-token" ref={tokenInput} type="password" autoComplete="off" value={token} disabled={generating} placeholder="输入管理员令牌" onChange={event => setToken(event.target.value)} /></label>
      <div className="detail-report-actions"><button className="detail-button" type="button" disabled={generating} onClick={() => { setNeedsAuthorization(false); setToken(""); setError(""); }}>取消</button><button className="detail-button primary" type="submit" disabled={disabled || generating || !token.trim()}>验证并生成</button></div>
    </form> : <div className="detail-report-actions">
      {report && <button className="detail-button" type="button" disabled={disabled || generating} onClick={() => onOpen(report.id)}>查看上次报告</button>}
      <button id="generate-test-report" className="detail-button primary" type="button" disabled={disabled || loading || generating} onClick={() => void generate()}>{generating ? "正在生成报告…" : report ? "重新生成报告" : "一键生成测试报告"}</button>
    </div>}
    {!!error && <p className="detail-report-error" role="alert">{error}</p>}
  </section>;
}
