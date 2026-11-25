import { useEffect, useState } from "react";
import type { TestReport } from "../../../src/test-reports/types.js";
import { parseReportId, reportIdPattern, reportParams } from "./report-model.js";
import { useReportResource } from "./useReportResource.js";
import "./reports.css";

/** The workspace is an index. Reports are complete HTML documents in a new tab. */
export function ReleaseReportPage() {
  const [id, setId] = useState(() => reportParams(location.hash).get("id") || "");
  const [draft, setDraft] = useState(id), [invalid, setInvalid] = useState(false), [reload, setReload] = useState(0);
  useEffect(() => { const change = () => { if (location.hash.split("?")[0] === "#reports") { const next = reportParams(location.hash).get("id") || ""; setId(next); setDraft(next); setInvalid(false); } }; window.addEventListener("hashchange", change); return () => window.removeEventListener("hashchange", change); }, []);
  const { value: report, error } = useReportResource<TestReport>(reportIdPattern.test(id) ? `/api/v1/test-reports/${id}` : undefined, reload);
  return <section className="report-workspace" aria-labelledby="release-reports-title"><header className="report-page-heading"><div><h1 id="release-reports-title">测试报告</h1></div></header>
    <form className="report-panel report-opening" onSubmit={event => { event.preventDefault(); const next = parseReportId(draft); if (!next) { setInvalid(true); return; } setInvalid(false); if (next === id) setReload(value => value + 1); else location.hash = "reports?id=" + encodeURIComponent(next); }}><label className="report-field">报告链接或编号<input value={draft} onChange={event => { setDraft(event.target.value); setInvalid(false); }} required aria-invalid={invalid} placeholder="粘贴报告链接或编号" /></label><button className="platform-primary">查找报告</button></form>
    {(invalid || (id && !reportIdPattern.test(id))) && <p role="alert">请输入此平台的有效报告链接或编号。</p>}
    {error ? <div className="report-message" role="alert">报告不存在或暂时无法读取，请核对链接。<button className="platform-button" onClick={() => setReload(value => value + 1)}>重试</button></div> : report?.id === id ? <article className="report-panel"><h2>{report.model.document.reportTitle}</h2><p>{report.model.document.taskTitle}</p><p className="report-hint">{report.approvalState === "signed" ? "已签发" : "待签发"} · {report.bugReviews?.length ?? 0} 项评估不解</p><a className="platform-primary" href={`/api/v1/test-reports/${encodeURIComponent(report.id)}/page`} target="_blank" rel="noopener noreferrer">打开报告（新标签页）</a></article> : reportIdPattern.test(id) ? <p role="status">正在读取报告…</p> : null}
  </section>;
}
