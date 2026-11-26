import { useEffect, useState } from "react";
import type { TestReportList, TestReportListQuery } from "../../../src/test-reports/types.js";
import { platformLabel } from "../../../src/release-testing/catalog.js";
import { PlatformIcon } from "../../shared/BrandIcon.js";
import { Icon } from "../../shared/Icon.js";
import { Select } from "../../shared/Select.js";
import { requestJson } from "../../shared/api.js";
import { parseReportId, reportParams, reportTime } from "./report-model.js";
import "./reports.css";
import "./report-directory.css";

type Filters = Omit<TestReportListQuery, "pageSize">;
function filtersFromHash(): Filters {
  const params = reportParams(location.hash), approval = params.get("approval"), page = Number(params.get("page"));
  return { query: (params.get("q") || params.get("id") || "").slice(0, 200), projectId: params.get("project") || "",
    approval: approval === "signed" || approval === "pending-signature" ? approval : "all",
    versions: params.get("versions") === "all" || params.has("id") ? "all" : "latest",
    page: Number.isSafeInteger(page) && page > 0 && page <= 1_000_000 ? page : 1 };
}

/** The directory links to frozen HTML documents; it never generates a report. */
export function ReleaseReportPage() {
  const [filters, setFilters] = useState(filtersFromHash);
  const [draft, setDraft] = useState(filters.query), [revision, refresh] = useState(0);
  const params = new URLSearchParams({ q: filters.query, project: filters.projectId, approval: filters.approval, versions: filters.versions, page: String(filters.page) });
  const path = `/api/v1/test-reports/list?${params}`;
  const [resource, setResource] = useState<{ path: string; data?: TestReportList; loading: boolean; error?: string }>({ path, loading: true });
  const data = resource.path === path ? resource.data : undefined;
  const error = resource.path === path ? resource.error : undefined;
  const loading = resource.path !== path || resource.loading;
  const [projects, setProjects] = useState<TestReportList["projects"]>([]);
  useEffect(() => {
    const change = () => { if (location.hash.split("?")[0] === "#reports") setFilters(filtersFromHash()); };
    window.addEventListener("hashchange", change); return () => window.removeEventListener("hashchange", change);
  }, []);
  useEffect(() => { setDraft(filters.query); }, [filters.query]);
  useEffect(() => {
    const controller = new AbortController();
    setResource(previous => ({ path, data: previous.path === path ? previous.data : undefined, loading: true }));
    void requestJson<TestReportList>(path, { signal: controller.signal }).then(value => {
      if (!controller.signal.aborted) { setResource({ path, data: value, loading: false }); setProjects(value.projects); }
    }).catch(cause => {
      if (!controller.signal.aborted) setResource(previous => ({ ...previous, loading: false, error: cause instanceof Error ? cause.message : "报告列表读取失败" }));
    });
    return () => controller.abort();
  }, [path, revision]);
  useEffect(() => {
    const focus = () => { if (document.visibilityState === "visible") refresh(value => value + 1); };
    window.addEventListener("focus", focus); return () => window.removeEventListener("focus", focus);
  }, []);
  const update = (patch: Partial<Filters>) => {
    const next = { ...filters, page: 1, ...patch };
    const query = new URLSearchParams();
    if (next.query) query.set("q", next.query);
    if (next.projectId) query.set("project", next.projectId);
    if (next.approval !== "all") query.set("approval", next.approval);
    if (next.versions !== "latest") query.set("versions", next.versions);
    if (next.page > 1) query.set("page", String(next.page));
    const hash = `#reports${query.size ? `?${query}` : ""}`;
    if (location.hash === hash) refresh(value => value + 1);
    else { setFilters(next); location.hash = hash; }
  };
  const page = data?.page ?? filters.page, pages = Math.max(1, Math.ceil((data?.total ?? 0) / (data?.pageSize ?? 7)));
  const filtered = Boolean(filters.query || filters.projectId || filters.approval !== "all");
  const projectOptions = [{ value: "", label: "全部项目" }, ...projects.map(project => ({ value: project.id, label: project.name }))];
  if (filters.projectId && !projectOptions.some(option => option.value === filters.projectId)) projectOptions.push({ value: filters.projectId, label: "所选项目" });
  return <section className="report-workspace report-directory" aria-labelledby="release-reports-title">
    <header className="report-page-heading"><div><h1 id="release-reports-title">测试报告</h1><span className="report-directory-count">{data ? `共 ${data.total} 份` : "报告列表"}</span></div><button type="button" className="platform-button" aria-busy={loading} disabled={loading} onClick={() => refresh(value => value + 1)}>刷新列表</button></header>
    <div className="report-directory-tools">
      <form className="report-opening" onSubmit={event => { event.preventDefault(); const id = parseReportId(draft); update({ query: id ?? draft.trim(), ...(id ? { versions: "all" } : {}) }); }}>
        <label className="report-field">搜索报告<input type="search" value={draft} maxLength={200} onChange={event => setDraft(event.target.value)} placeholder="任务、项目、负责人或报告链接" /></label><button className="platform-primary">搜索</button>
      </form>
      <Select id="report-project" label="项目" placeholder="全部项目" value={filters.projectId} options={projectOptions} onChange={projectId => update({ projectId })} />
      <Select id="report-approval" label="签发状态" value={filters.approval} options={[{ value: "all", label: "全部状态" }, { value: "pending-signature", label: "待签发" }, { value: "signed", label: "已签发" }]} onChange={approval => update({ approval: approval as Filters["approval"] })} />
    </div>
    <section className="report-directory-panel" aria-label="报告列表">
      <div className="report-directory-bar"><div className="report-version-tabs" role="group" aria-label="版本范围">{([{ value: "latest", label: "最新报告" }, { value: "all", label: "全部版本" }] as const).map(item => <button key={item.value} type="button" aria-pressed={filters.versions === item.value} onClick={() => update({ versions: item.value })}>{item.label}</button>)}</div><span>按生成时间倒序</span></div>
      <div className="report-directory-columns" aria-hidden="true"><span>报告 / 任务</span><span>主责 / 生成时间</span><span>签发</span><span>查看</span></div>
      <div className="report-directory-body" aria-busy={loading}>
        {error && <div className="report-directory-error" role="alert"><span>{data ? "刷新失败，当前显示上次读取的列表。" : error}</span><button type="button" className="platform-button" onClick={() => refresh(value => value + 1)}>重试</button></div>}
        {data?.items.length ? <ol className="report-directory-rows">{data.items.map(report => <li key={report.id} className="report-directory-row" data-report-id={report.id}>
          <div className="report-directory-document"><span className={`report-directory-paper${report.approvalState === "signed" ? " is-signed" : ""}`} aria-hidden="true"><Icon name="report" /></span><div className="report-directory-copy"><div className="report-directory-title"><h2 title={report.taskTitle || report.reportTitle}><a href={`/api/v1/test-reports/${encodeURIComponent(report.id)}/page`} target="_blank" rel="noopener noreferrer">{report.taskTitle || report.reportTitle}</a></h2><span className="report-version-label">{report.isLatest ? "最新" : "历史版本"}</span></div><div className="report-directory-meta"><span title={report.reportTitle}>{report.projectName}</span><span className="report-directory-platforms">{report.platforms.map(platform => <span key={platform} title={platformLabel(platform)}><PlatformIcon platform={platform} /><span>{platformLabel(platform)}</span></span>)}</span></div></div></div>
          <div className="report-directory-date"><span>{report.owner || "未分配"}</span><time dateTime={report.generatedAt}>{reportTime(report.generatedAt)}</time></div>
          <div className="report-directory-approval"><span className={`report-approval-label${report.approvalState === "signed" ? " is-signed" : ""}`}>{report.approvalState === "signed" ? "已签发" : "待签发"}</span><small title={report.signedAt ? reportTime(report.signedAt) : undefined}>{report.signers.join("、") || (report.reviewCount ? `${report.reviewCount} 项评估不解` : "")}</small></div>
          <a className="report-directory-open" href={`/api/v1/test-reports/${encodeURIComponent(report.id)}/page`} target="_blank" rel="noopener noreferrer" aria-label={`打开报告（新标签页）：${report.taskTitle || report.reportTitle}`} title="在新标签页打开"><Icon name="arrow" /></a>
        </li>)}</ol> : !error && <div className="report-directory-empty" role="status"><Icon name="report" /><strong>{loading ? "正在读取报告…" : filtered ? "没有匹配的报告" : "暂无测试报告"}</strong>{!loading && <p>{filtered ? "调整筛选条件，或查看全部版本。" : "任务完成全部平台测试后，生成的报告会出现在这里。"}</p>}{!loading && filtered && <button className="platform-button" onClick={() => update({ query: "", projectId: "", approval: "all", versions: "all" })}>清除筛选</button>}</div>}
      </div>
      <footer className="report-directory-pagination"><span>{data ? `共 ${data.total} 份 · 每页 ${data.pageSize} 份` : "每页 7 份"}</span><nav aria-label="报告分页"><button type="button" className="platform-button" aria-label="上一页报告" disabled={loading || !data || page <= 1} onClick={() => update({ page: page - 1 })}>上一页</button><span aria-live="polite">{data ? `${page} / ${pages}` : "— / —"}</span><button type="button" className="platform-button" aria-label="下一页报告" disabled={loading || !data || page >= pages} onClick={() => update({ page: page + 1 })}>下一页</button></nav></footer>
    </section>
  </section>;
}
