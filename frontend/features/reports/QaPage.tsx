import { useEffect, useState } from "react";
import type { QaHistory } from "../../../src/reporting/page.js";
import { Select } from "../../shared/Select.js";
import { reportParams } from "./report-model.js";
import { useReportResource } from "./useReportResource.js";
import { QaReportView } from "./QaReportView.js";
import "./reports.css";

export function QaPage({ active }: { active: boolean }) {
  const [query, setQuery] = useState(() => reportParams(location.hash).toString());
  const [reload, setReload] = useState(0), [date, setDate] = useState(""), [compare, setCompare] = useState("");
  useEffect(() => { if (active) setQuery(reportParams(location.hash).toString()); }, [active]);
  useEffect(() => { const change = () => { if (location.hash.split("?")[0] === "#qa") setQuery(reportParams(location.hash).toString()); }; window.addEventListener("hashchange", change); return () => window.removeEventListener("hashchange", change); }, []);
  const params = new URLSearchParams(query), profile = params.get("profile") || "app";
  const { value: view, error } = useReportResource<QaHistory>("/api/v1/reports/qa/history?" + query, reload);
  useEffect(() => { setDate(view?.snapshot?.date ?? ""); setCompare(view?.comparisonDate ?? ""); }, [view]);
  const navigate = (extra: Record<string, string>, reset = false) => { const next = reset ? new URLSearchParams() : new URLSearchParams(query); for (const [key, value] of Object.entries(extra)) { if (value) next.set(key, value); else next.delete(key); } location.hash = "qa?" + next.toString(); };
  const share = new URLSearchParams({ profile, ...(view ? { scope: view.scope } : {}), ...(view?.snapshot ? { date: view.snapshot.date } : {}), ...(params.get("compare") ? { compare: params.get("compare")! } : {}), ...(params.get("all") === "1" ? { all: "1" } : {}) });
  return <section className="report-workspace" aria-labelledby="qa-title"><header className="report-page-heading"><div><p className="platform-eyebrow">每日质量回顾</p><h1 id="qa-title">{profile === "web" ? "Web" : "App"} QA 日报</h1><p>查看每日快照、缺陷变化和首日未闭环清单。</p></div><div className="report-actions">{view && <a className="platform-button" href={"/reports/qa?" + share} target="_blank" rel="noreferrer">独立页面 / 打印</a>}<button className="platform-button" onClick={() => setReload(value => value + 1)}>重新读取</button></div></header>
    <form className="report-panel report-filters" onSubmit={event => { event.preventDefault(); navigate({ date, compare }); }}>
      <Select id="qa-profile" label="报告范围" value={profile} options={[{ value: "app", label: "App 日报" }, { value: "web", label: "Web 日报" }]} onChange={value => navigate({ profile: value }, true)} />
      <Select id="qa-date" label="报告日期" value={date} disabled={!view?.history.length} options={(view?.history ?? []).map(item => ({ value: item.date, label: item.date }))} placeholder="尚无快照" onChange={value => { setDate(value); if (compare >= value) setCompare(""); }} />
      <Select id="qa-compare" label="对比日期" value={compare && (view?.history.some(item => item.date === compare) ?? false) ? compare : ""} disabled={!view?.history.length} options={[{ value: "", label: "前一自然日" }, ...(view?.history ?? []).filter(item => item.date < date).map(item => ({ value: item.date, label: item.date }))]} placeholder="前一自然日" onChange={setCompare} />
      <button className="platform-primary" disabled={!view?.snapshot}>查看回顾</button>
    </form>
    {error ? <div className="report-message" role="alert"><p>日报暂时无法读取，可能尚未配置或所选日期没有快照。{error.includes("Comparison date") ? "对比日期必须早于报告日期。" : ""}</p><button className="platform-button" onClick={() => navigate({ profile }, true)}>查看最新快照</button></div> : view ? <QaReportView view={view} showAll={params.get("all") === "1"} onShowAll={() => navigate({ all: params.get("all") === "1" ? "" : "1" })} onDate={value => navigate({ date: value, compare: "" })} /> : <p role="status">正在读取日报快照…</p>}
  </section>;
}
