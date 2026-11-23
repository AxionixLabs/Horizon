import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { QaRecentReport } from "../../../src/reporting/recent.js";
import { useReportResource } from "./useReportResource.js";
import { QaReportView } from "./QaReportView.js";
import { qaDate, qaQuery, qaUnresolved, qaWeek, qaWeekday } from "./qa-model.js";
import "../../public/qa-report.css";

export function QaPage({ active }: { active: boolean }) {
  const [query, setQuery] = useState(() => qaQuery(location.hash).toString());
  const [reload, setReload] = useState(0), [search, setSearch] = useState("");
  const [expanded, setExpanded] = useState<Record<string, number[]>>({});
  useEffect(() => { if (active) setQuery(qaQuery(location.hash).toString()); }, [active]);
  useEffect(() => {
    const change = () => { if (location.hash.split("?")[0] === "#qa") setQuery(qaQuery(location.hash).toString()); };
    window.addEventListener("hashchange", change);
    return () => window.removeEventListener("hashchange", change);
  }, []);
  const params = new URLSearchParams(query), profile = params.get("profile") || "app", showAll = params.get("all") === "1";
  const requestQuery = new URLSearchParams(params); requestQuery.delete("all");
  const path = "/api/v1/reports/qa/recent?" + requestQuery;
  const resource = useReportResource<QaRecentReport>(path, reload);
  const cached = useRef<{ path: string; view: QaRecentReport } | undefined>(undefined);
  useEffect(() => { if (resource.value) cached.current = { path, view: resource.value }; }, [path, resource.value]);
  // Keep the last complete report mounted while a date/profile/reload request is in flight.
  // The request still replaces it atomically, so an older response can never win.
  const view = resource.value ?? cached.current?.view;
  const loading = resource.loading;
  const displayProfile = view?.profile ?? profile;
  const groupKey = `${displayProfile}:${view?.scope ?? ""}`, expandedIds = new Set(expanded[groupKey] ?? []);
  const pendingScroll = useRef<number | null>(null);
  useLayoutEffect(() => {
    if (!resource.value || pendingScroll.current === null) return;
    const top = pendingScroll.current;
    pendingScroll.current = null;
    window.scrollTo({ top, left: 0, behavior: "auto" });
  }, [resource.value]);
  useEffect(() => { if (resource.error) pendingScroll.current = null; }, [resource.error]);
  const navigate = (extra: Record<string, string>, reset = false) => {
    const top = window.scrollY;
    const next = reset ? new URLSearchParams() : new URLSearchParams(query);
    for (const [key, value] of Object.entries(extra)) { if (value) next.set(key, value); else next.delete(key); }
    const nextRequest = new URLSearchParams(next);
    nextRequest.delete("all");
    const requestChanges = path !== "/api/v1/reports/qa/recent?" + nextRequest;
    pendingScroll.current = requestChanges ? top : null;
    location.hash = "qa?" + next.toString();
    // Hash navigation may try to resolve the new fragment and jump to the top
    // before React receives the change. Restore the position immediately; the
    // layout effect below repeats this after the replacement data is committed.
    window.scrollTo({ top, left: 0, behavior: "auto" });
  };
  const expand = (ids: number[], open: boolean) => setExpanded(current => {
    const next = new Set(current[groupKey] ?? []);
    for (const id of ids) { if (open) next.add(id); else next.delete(id); }
    return { ...current, [groupKey]: [...next] };
  });
  const share = new URLSearchParams({ profile: displayProfile, ...(view ? { scope: view.scope } : {}), ...(view?.snapshot ? { date: view.snapshot.date } : {}), ...(showAll ? { all: "1" } : {}) });
  const reloadReport = () => { pendingScroll.current = window.scrollY; setReload(value => value + 1); };
  const hasSnapshot = Boolean(view?.snapshot);
  return <section className="qa-workspace" aria-labelledby="qa-title" aria-busy={loading || undefined}>
    <header className="qa-page-heading"><div><p className="qa-eyebrow">最近一周 · 每日质量回顾</p><h1 id="qa-title">{displayProfile === "web" ? "Web" : "App"} QA 日报</h1><p>按项目查看缺陷与进展</p></div>
      <div className="qa-heading-actions"><a className={hasSnapshot ? undefined : "is-placeholder"} aria-hidden={!hasSnapshot} tabIndex={hasSnapshot ? undefined : -1} href={hasSnapshot ? "/reports/qa?" + share : undefined} target="_blank" rel="noreferrer">独立页面 / 打印</a><button type="button" disabled={loading} onClick={reloadReport}>{loading ? "读取中…" : "重新读取"}</button></div>
    </header>
    <section className={`qa-week-panel${loading ? " is-loading" : ""}`} aria-label="最近七天日报" aria-busy={loading || undefined}><div className="qa-week-heading"><div className="qa-segment" aria-label="报告范围">
      {(["app", "web"] as const).map(id => <button type="button" key={id} aria-pressed={displayProfile === id} onClick={() => { setSearch(""); navigate({ profile: id }, true); }}>{id === "app" ? "App 日报" : "Web 日报"}</button>)}
    </div><span>{view ? `${qaDate(view.window.from)} — ${qaDate(view.window.to)}` : "最近 7 天"}<small>北京时间</small></span></div>
      {view ? <div className="qa-week-days">{qaWeek(view.window).map(date => {
        const day = view.days.find(item => item.date === date);
        return <button type="button" key={date} className="qa-day" aria-pressed={date === view.selectedDate} aria-label={`${date} ${day ? `${qaUnresolved(day.totals)} 个未关闭 BUG` : "未采集"}`} disabled={!day} onClick={() => navigate({ date })}>
          <span>{date === view.window.to ? "今天" : qaWeekday(date)}</span><strong>{date.slice(5).replace("-", "/")}</strong><small>{day ? `${qaUnresolved(day.totals)} 未关闭` : "未采集"}</small>
        </button>;
      })}</div> : <div className="qa-week-days qa-week-placeholder" aria-hidden="true">{Array.from({ length: 7 }, (_, index) => <span key={index} />)}</div>}
    </section>
    <div className="qa-status-slot" role={resource.error ? "alert" : "status"} aria-live="polite">{resource.error ? "日报更新失败，仍保留上次已读取的内容，请重试。" : loading && view ? "正在更新日报…" : view?.selectionReset ? (view.snapshot ? "仅展示最近 7 天，已切换至最近可用日报" : "所选日期已超出最近 7 天") : null}</div>
    {view ? <div className="qa-content-frame" aria-busy={loading || undefined}><QaReportView view={view} showAll={showAll} onShowAll={all => navigate({ all: all ? "1" : "" })} search={search} onSearch={setSearch} expanded={expandedIds} onExpand={expand} /></div>
      : resource.error ? <div className="qa-empty" role="alert"><h2>日报暂时无法读取</h2><p>请稍后重试，或确认当前范围已配置日报</p><button type="button" className="qa-text-action" onClick={() => navigate({ profile }, true)}>返回最近一周</button></div>
      : <div className="qa-empty" role="status">正在读取最近一周的日报…</div>}
    <p className="qa-footnote">日报记录采集时的禅道状态 · 未解决的 BUG 持续展示</p>
  </section>;
}
