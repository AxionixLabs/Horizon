import { useEffect, useRef, useState, type CSSProperties } from "react";
import type { TestReportList, TestReportListQuery, TestReportSummary } from "../../../src/test-reports/types.js";
import { platformLabel } from "../../../src/release-testing/catalog.js";
import { reportLifecycle } from "../../../src/test-reports/presentation.js";
import { PlatformIcon } from "../../shared/BrandIcon.js";
import { Icon } from "../../shared/Icon.js";
import { Select } from "../../shared/Select.js";
import { ApiError, requestJson } from "../../shared/api.js";
import { useAuth } from "../../app/auth.js";
import { useFeedback } from "../../shared/FeedbackProvider.js";
import { parseReportId, reportParams, reportTime } from "./report-model.js";
import "./reports.css";
import "./report-directory.css";

type Filters = Omit<TestReportListQuery, "pageSize">;
function filtersFromHash(): Filters {
  const params = reportParams(location.hash), approval = params.get("approval"), page = Number(params.get("page"));
  return { query: (params.get("q") || params.get("id") || "").slice(0, 200), projectId: params.get("project") || "",
    approval: approval === "returned" ? "draft" : approval === "draft" || approval === "signed" || approval === "pending-signature" ? approval : "all",
    versions: params.get("versions") === "all" || params.has("id") ? "all" : "latest",
    page: Number.isSafeInteger(page) && page > 0 && page <= 1_000_000 ? page : 1 };
}

/** The directory links to frozen HTML documents; it never generates a report. */
export function ReleaseReportPage() {
  const { user } = useAuth(), { confirm, notify } = useFeedback();
  const canDelete = user?.roles.includes("super_admin") === true;
  const deleteLock = useRef(false), [deleting, setDeleting] = useState<string>();
  const [filters, setFilters] = useState(filtersFromHash);
  const [draft, setDraft] = useState(filters.query), [revision, refresh] = useState(0);
  const params = new URLSearchParams({ q: filters.query, project: filters.projectId, approval: filters.approval, versions: filters.versions, page: String(filters.page) });
  const path = `/api/v1/test-reports/list?${params}`;
  const [resource, setResource] = useState<{ path: string; data?: TestReportList; loading: boolean; error?: string }>({ path, loading: true });
  const data = resource.data;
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
    setResource(previous => ({ path, data: previous.data, loading: true }));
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
  const remove = async (report: TestReportSummary) => {
    if (!canDelete || deleteLock.current) return;
    deleteLock.current = true;
    let attempted = false;
    try {
      const consequence = report.isLatest && report.approvalState === "signed"
        ? "此报告仍授权的待发布平台将回到报告准备，需重新生成并申请签发；已上线平台不回退。" : "";
      if (!await confirm("删除报告快照", `「${report.taskTitle || report.reportTitle}」\n${reportTime(report.generatedAt)}\n删除后无法恢复，原报告链接将失效。${consequence}`, "删除快照")) return;
      attempted = true;
      setDeleting(report.id);
      const endpoint = `/api/v1/test-reports/${encodeURIComponent(report.id)}`;
      try {
        await requestJson(endpoint, { method: "DELETE", body: JSON.stringify({ expectedVersion: report.deletionVersion }) });
      } catch (cause) {
        let removed = cause instanceof ApiError && cause.status === 404;
        if (cause instanceof ApiError && !cause.status) {
          // A lost response may already have committed. Only read back; never repeat DELETE.
          try { await requestJson(endpoint); } catch (check) { removed = check instanceof ApiError && check.status === 404; }
        }
        if (!removed) throw cause;
      }
      notify("报告快照已删除");
    } catch (cause) { notify(cause instanceof Error ? cause.message : "报告删除失败，请刷新确认后重试", true); }
    finally { deleteLock.current = false; setDeleting(undefined); if (attempted) refresh(value => value + 1); }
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
      <Select id="report-approval" label="报告状态" value={filters.approval} options={[{ value: "all", label: "全部状态" }, { value: "draft", label: "草稿" }, { value: "pending-signature", label: "待签发" }, { value: "signed", label: "已签发" }]} onChange={approval => update({ approval: approval as Filters["approval"] })} />
    </div>
    <section className="report-directory-panel" aria-label="报告列表" data-can-delete={canDelete} style={{ "--report-visible-rows": Math.max(1, Math.min(data?.total ?? 1, data?.pageSize ?? 7)) } as CSSProperties}>
      <div className="report-directory-bar"><div className="report-version-tabs" role="group" aria-label="版本范围">{([{ value: "latest", label: "最新报告" }, { value: "all", label: "全部版本" }] as const).map(item => <button key={item.value} type="button" aria-pressed={filters.versions === item.value} onClick={() => update({ versions: item.value })}>{item.label}</button>)}</div>{error ? <div className="report-directory-error" role="alert"><span title={error}>{data ? "列表未更新" : "读取失败"}</span><button type="button" onClick={() => refresh(value => value + 1)}>重试</button></div> : <span role="status">{loading ? "正在更新…" : "按生成时间倒序"}</span>}</div>
      <div className="report-directory-columns" aria-hidden="true"><span>报告 / 任务</span><span>主责 / 生成时间</span><span>报告状态</span><span>{canDelete ? "操作" : "查看"}</span></div>
      <div className="report-directory-body" aria-busy={loading}>
        {data?.items.length ? <ol className="report-directory-rows">{data.items.map(report => { const lifecycle = reportLifecycle({ ...report, isCurrent: report.isLatest }); return <li key={report.id} className="report-directory-row" data-report-id={report.id}>
          <div className="report-directory-document"><span className={`report-directory-paper${lifecycle.state === "signed" ? " is-signed" : ""}`} aria-hidden="true"><Icon name="report" /></span><div className="report-directory-copy"><div className="report-directory-title"><h2 title={report.taskTitle || report.reportTitle}><a href={`/api/v1/test-reports/${encodeURIComponent(report.id)}/page`} target="_blank" rel="noopener noreferrer">{report.taskTitle || report.reportTitle}</a></h2><span className="report-version-label">{report.isLatest ? report.supersedesReportIds?.length ? "重新生成" : "当前版本" : "历史版本"}</span></div><div className="report-directory-meta"><span title={report.reportTitle}>{report.projectName}</span>{(report.requirementCount ?? 1) > 1 && <span>{report.requirementCount} 个需求</span>}<span className="report-directory-platforms">{report.platforms.map(platform => <span key={platform} title={platformLabel(platform)}><PlatformIcon platform={platform} /><span>{platformLabel(platform)}</span></span>)}</span></div></div></div>
          <div className="report-directory-date"><span>{report.owner || "未分配"}</span><time dateTime={report.generatedAt}>{reportTime(report.generatedAt)}</time></div>
          <div className="report-directory-approval"><span className="report-approval-label" data-report-state={lifecycle.state}>{lifecycle.label}</span><small title={report.invalidReason || lifecycle.notice || (report.signedAt ? reportTime(report.signedAt) : undefined)}><span>{report.signers.join("、")}</span>{report.signers.length && lifecycle.notice ? " · " : ""}{lifecycle.notice}</small></div>
          <div className="report-directory-actions"><a className="report-directory-open" href={`/api/v1/test-reports/${encodeURIComponent(report.id)}/page`} target="_blank" rel="noopener noreferrer" aria-label={`打开报告（新标签页）：${report.taskTitle || report.reportTitle}`} title="在新标签页打开"><Icon name="arrow" /></a>{canDelete && <button type="button" className="report-directory-delete" disabled={loading || Boolean(deleting)} aria-busy={deleting === report.id} aria-label={`删除报告快照：${report.taskTitle || report.reportTitle}`} title="删除快照" onClick={() => void remove(report)}><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5m4-5v5" /></svg></button>}</div>
        </li>; })}</ol> : <div className="report-directory-empty" role="status"><Icon name="report" /><strong>{!data ? error ? "报告暂时无法读取" : "正在读取报告…" : filtered ? "没有匹配的报告" : "暂无测试报告"}</strong>{data && <p>{filtered ? "调整筛选条件，或查看全部版本。" : "任务完成相关平台测试后，生成的报告会出现在这里。"}</p>}{data && filtered && <button className="platform-button" onClick={() => update({ query: "", projectId: "", approval: "all", versions: "all" })}>清除筛选</button>}</div>}
      </div>
      <footer className="report-directory-pagination"><span>{data ? `共 ${data.total} 份 · 每页 ${data.pageSize} 份` : "每页 7 份"}</span><nav aria-label="报告分页"><button type="button" className="platform-button" aria-label="上一页报告" disabled={loading || !data || page <= 1} onClick={() => update({ page: page - 1 })}>上一页</button><span aria-live="polite">{data ? `${page} / ${pages}` : "— / —"}</span><button type="button" className="platform-button" aria-label="下一页报告" disabled={loading || !data || page >= pages} onClick={() => update({ page: page + 1 })}>下一页</button></nav></footer>
    </section>
  </section>;
}
