import { useCallback, useEffect, useRef, useState } from "react";
import { PAGE_SIZE, filterRecords, localDate } from "../../../src/overtime/model.js";
import type { OvertimeRecord } from "../../../src/overtime/types.js";
import { useAuth } from "../../app/auth.js";
import { ApiError } from "../../shared/api.js";
import { createClientUuid } from "../../shared/client-id.js";
import { Select } from "../../shared/Select.js";
import { overtimeApi } from "./api.js";
import { OvertimeExport } from "./OvertimeExport.js";
import { YearNavigation } from "./YearNavigation.js";
import { LedgerView } from "./LedgerView.js";
import { CalendarView } from "./CalendarView.js";
import { RecordEditor } from "./RecordEditor.js";
import { OvertimeIcon as Icon } from "./OvertimeIcon.js";
import "./styles/feature.css";

export function OvertimePage({ active = true }: { active?: boolean }) {
  const auth = useAuth(), today = localDate();
  const [year, setYear] = useState(Number(today.slice(0, 4))), [month, setMonth] = useState(Number(today.slice(5, 7))), [date, setDate] = useState(today);
  const [data, setData] = useState<Awaited<ReturnType<typeof overtimeApi.load>>>();
  const [loading, setLoading] = useState(true), [error, setError] = useState(""), [revision, setRevision] = useState(0);
  const [view, setView] = useState<"list" | "calendar">("list"), [page, setPage] = useState(1), [search, setSearch] = useState(""), [person, setPerson] = useState(""), [status, setStatus] = useState("");
  const [selected, setSelected] = useState<OvertimeRecord>(), [lastSaved, setLastSaved] = useState("");
  const refreshAuth = useRef(auth.refresh); refreshAuth.current = auth.refresh;
  const generation = useRef(0), refresh = useCallback(() => setRevision(current => current + 1), []);
  useEffect(() => {
    if (!active) return;
    const version = ++generation.current, controller = new AbortController(); setLoading(true);
    void overtimeApi.load(year, controller.signal).then(value => { if (generation.current === version && !controller.signal.aborted) {
      setData(value); setError("");
      if (value.scope === "self") setSelected(current => current?.personId === auth.user?.id ? current : undefined);
    } }).catch(error => {
      if (controller.signal.aborted || generation.current !== version) return;
      if (error instanceof ApiError && (error.status === 401 || error.status === 403)) { setData(undefined); setSelected(undefined); void refreshAuth.current(); }
      setError(error instanceof Error ? error.message : "暂时无法读取记录");
    }).finally(() => { if (generation.current === version && !controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [year, revision, active, auth.user?.id]);
  useEffect(() => {
    if (!active) return;
    const resume = () => { if (!document.hidden) refresh(); };
    window.addEventListener("focus", resume); document.addEventListener("visibilitychange", resume);
    return () => { window.removeEventListener("focus", resume); document.removeEventListener("visibilitychange", resume); };
  }, [active, refresh]);
  const records = data?.year === year ? data.records : [], filtered = filterRecords(records, { year, month, search, person, status });
  const pages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE)), currentPage = Math.min(page, pages), offset = (currentPage - 1) * PAGE_SIZE;
  const changeMonth = (year: number, month: number) => { setYear(year); setMonth(month); setDate(""); setPage(1); };
  const clear = () => { setSearch(""); setPerson(""); setStatus(""); setPage(1); };
  const create = (date = localDate()) => {
    if (!auth.user || loading || error) return;
    setSelected({ id: createClientUuid(), date, personId: auth.user.id, person: auth.user.displayName, content: "", outcome: "", periods: [], rest: 0, revision: 0, updatedAt: "" });
  };
  const saved = (record: OvertimeRecord) => {
    generation.current++; setSelected(undefined); setError(""); setLastSaved(record.id); clear();
    const target = Number(record.date.slice(0, 4));
    setData(current => current && current.year === target ? { ...current, records: [...current.records.filter(item => item.id !== record.id), record] } : current);
    setYear(target); setMonth(Number(record.date.slice(5, 7))); setDate(record.date); refresh();
  };
  const removed = (record: OvertimeRecord) => { generation.current++; setSelected(undefined); setData(current => current ? { ...current, records: current.records.filter(item => item.id !== record.id) } : current); refresh(); };
  const hasFilters = Boolean(search || person || status), initialLoading = loading && data?.year !== year;
  return <div className="overtime-app"><div className="workspace">
    <header className="page-heading">
      <div><h1>加班清单<span className="title-rule" /></h1><p>时间有迹，成果可循 · {data?.scope === "all" ? "查看全部人员" : "我的记录"}</p></div>
      <div className="heading-actions">
        <OvertimeExport records={filtered} year={year} month={month} active={active} disabled={loading || Boolean(error)} />
        <button className="button primary" disabled={loading || Boolean(error)} onClick={() => create()}><Icon name="plus" />填写记录</button>
      </div>
    </header>
    <YearNavigation year={year} month={month} active={active} records={records} years={data?.years ?? []} loading={data?.year !== year || Boolean(error)} onYear={value => changeMonth(value, month)} onMonth={value => changeMonth(year, value)} />
    <section className="ledger" aria-label="加班记录" aria-busy={loading}>
      <div className="toolbar"><div className="view-switch" role="group" aria-label="记录视图">{(["list", "calendar"] as const).map(value => <button key={value} aria-pressed={view === value} onClick={() => setView(value)}><Icon name={value} />{value === "list" ? "清单" : "月历"}</button>)}</div>
        <label className="search-control"><Icon name="search" /><input type="search" aria-label="搜索记录" placeholder="搜索人员、内容或产物" value={search} onChange={event => { setSearch(event.target.value); setPage(1); }} /></label>
        <div className="filter-group">{data?.scope === "all" && <div className="filter"><Select id="ot-person" label="筛选人员" value={person} placeholder="全部人员" searchable options={[...new Map(records.map(record => [record.personId, { value: record.personId, label: record.person }])).values()]} onChange={value => { setPerson(value); setPage(1); }} /></div>}<div className="filter"><Select id="ot-status" label="筛选状态" value={status} placeholder="全部状态" options={[{ value: "", label: "全部状态" }, { value: "complete", label: "已填写" }, { value: "pending", label: "待补充" }]} onChange={value => { setStatus(value); setPage(1); }} /></div></div>
        <span className="result-count">{month ? `${month} 月` : "全年"} · {filtered.length} 条</span>
      </div>
      {hasFilters && <div className="filter-summary"><span id="filter-description">{[records.find(record => record.personId === person)?.person, status === "complete" ? "已填写" : status ? "待补充" : "", search && `“${search}”`].filter(Boolean).join(" · ")}</span><button className="text-button" onClick={clear}>清除筛选</button></div>}
      {error ? <div className="empty-state" role="alert"><Icon name="layers" /><h3>暂时无法读取记录</h3><p>{error}</p><button className="button secondary" onClick={refresh}>重新读取</button></div> : initialLoading ? <div className="empty-state" role="status"><span className="ot-spinner" aria-hidden="true" /><p>正在读取记录…</p></div> : view === "calendar" ? <CalendarView year={year} month={month} date={date} records={filtered} onDate={setDate} onMonth={changeMonth} onOpen={setSelected} onNew={create} /> : <div className="records">{filtered.length ? <LedgerView records={filtered} pageRecords={filtered.slice(offset, offset + PAGE_SIZE)} lastSaved={lastSaved} onOpen={setSelected} /> : <div className="empty-state"><span className="empty-mark"><Icon name={hasFilters ? "search" : "layers"} /></span><h3>{hasFilters ? "没有符合筛选的记录" : `${year} 年${month ? ` ${month} 月` : ""}，还没有记录`}</h3><p>{hasFilters ? "可以调整筛选条件，或清除当前筛选" : "从一条记录开始，时间会在这里慢慢沉积"}</p><button className="button secondary" onClick={hasFilters ? clear : () => create()}>{hasFilters ? "清除筛选" : "填写第一条记录"}</button></div>}</div>}
      {view === "list" && <footer className="ledger-footer"><span>{filtered.length ? `${offset + 1}—${Math.min(offset + PAGE_SIZE, filtered.length)} / ${filtered.length} 条 · 汇总仅计入已填写记录` : "0 条记录"}</span><div className="pagination"><button className="icon-button" aria-label="上一页" disabled={currentPage <= 1 || loading} onClick={() => setPage(currentPage - 1)}><Icon name="left" /></button><span>{currentPage} / {pages}</span><button className="icon-button" aria-label="下一页" disabled={currentPage >= pages || loading} onClick={() => setPage(currentPage + 1)}><Icon name="right" /></button></div></footer>}
    </section><footer className="workspace-footer"><span>一份记录，一段留存的时间</span><span>按年保存 · 人员绑定登录账号</span></footer>
  </div>{selected && auth.user && <RecordEditor key={selected.id} initial={selected} viewerId={auth.user.id} records={records} active={active} onClose={() => setSelected(undefined)} onSaved={saved} onRemoved={removed} />}</div>;
}
