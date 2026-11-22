import { useEffect, useState } from "react";
import type { TestReport } from "../../../src/test-reports/types.js";
import { parseReportId, reportIdPattern, reportParams } from "./report-model.js";
import { useReportResource } from "./useReportResource.js";
import { ReleaseReportView } from "./ReleaseReportView.js";
import "./reports.css";

export function ReleaseReportPage() {
  const [id, setId] = useState(() => reportParams(location.hash).get("id") || "");
  const [draft, setDraft] = useState(id), [invalid, setInvalid] = useState(false), [reload, setReload] = useState(0);
  useEffect(() => { const change = () => { if (location.hash.split("?")[0] === "#reports") { const next = reportParams(location.hash).get("id") || ""; setId(next); setDraft(next); setInvalid(false); } }; window.addEventListener("hashchange", change); return () => window.removeEventListener("hashchange", change); }, []);
  const { value: report, error } = useReportResource<TestReport>(reportIdPattern.test(id) ? `/api/v1/test-reports/${id}` : undefined, reload);
  if (report?.id === id && !error) return <section className="report-workspace release-report-workspace" aria-label="测试报告阅读器">
    <details className="report-switcher"><summary>打开其他报告</summary><form className="report-panel report-opening" onSubmit={event => { event.preventDefault(); const next = parseReportId(draft); if (!next) { setInvalid(true); return; } setInvalid(false); if (next === id) setReload(value => value + 1); else location.hash = "reports?id=" + encodeURIComponent(next); }}><label className="report-field">报告链接或编号<input value={draft} onChange={event => { setDraft(event.target.value); setInvalid(false); }} required aria-invalid={invalid} placeholder="输入报告链接或编号" /></label><button className="platform-primary">打开报告</button></form>{invalid && <p role="alert">请输入此平台的有效报告链接或编号</p>}</details>
    <ReleaseReportView report={report} />
  </section>;
  return <section className="report-workspace" aria-labelledby="release-reports-title"><header className="report-page-heading"><div><p className="platform-eyebrow">发布记录</p><h1 id="release-reports-title">发布报告</h1><p>查看已生成的测试报告、冻结缺陷及报告指纹。</p></div><span className="report-tag">只读快照</span></header>
    <form className="report-panel report-opening" onSubmit={event => { event.preventDefault(); const next = parseReportId(draft); if (!next) { setInvalid(true); return; } setInvalid(false); if (next === id) setReload(value => value + 1); else location.hash = "reports?id=" + encodeURIComponent(next); }}><label className="report-field">报告链接或编号<input value={draft} onChange={event => { setDraft(event.target.value); setInvalid(false); }} required aria-invalid={invalid} placeholder="粘贴此平台的报告链接或报告编号" /></label><button className="platform-primary">打开报告</button></form>
    {(invalid || (id && !reportIdPattern.test(id))) && <p role="alert">请输入此平台的有效报告链接或编号。</p>}
    {error ? <div className="report-message" role="alert">报告不存在或暂时无法读取，请核对链接。<button className="platform-button" onClick={() => setReload(value => value + 1)}>重试</button></div> : report ? report.id === id ? <ReleaseReportView report={report} /> : <p role="alert">返回的报告与所选记录不一致。</p> : reportIdPattern.test(id) ? <p role="status">正在读取报告…</p> : <div className="report-panel"><h2>查看一份已生成的报告</h2><p className="report-hint">输入报告链接打开原始快照。报告内容以生成时保存的数据为准。</p><p className="report-hint">支持下载 PDF、Word 和 Markdown；也可在独立页面阅读与打印。</p></div>}
  </section>;
}
