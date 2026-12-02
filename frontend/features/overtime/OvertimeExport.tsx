import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { OvertimeRecord } from "../../../src/overtime/types.js";
import { localDate, validDate } from "../../../src/overtime/model.js";
import { useAuth } from "../../app/auth.js";
import { ApiError } from "../../shared/api.js";
import { useFeedback } from "../../shared/FeedbackProvider.js";
import { useAnchoredPopover } from "../../shared/useAnchoredPopover.js";
import { overtimeApi } from "./api.js";
import { overtimeCsv, overtimeXlsx } from "./export.js";
import { OvertimeIcon as Icon } from "./OvertimeIcon.js";

export function OvertimeExport({ records, year, month, active, disabled }: {
  records: readonly OvertimeRecord[]; year: number; month: number; active: boolean; disabled: boolean;
}) {
  const { notify } = useFeedback(), auth = useAuth();
  const [open, setOpen] = useState(false), [busy, setBusy] = useState(false), [date, setDate] = useState(localDate);
  const root = useRef<HTMLDivElement>(null), trigger = useRef<HTMLButtonElement>(null), menu = useRef<HTMLDivElement>(null);
  const pending = useRef<AbortController | null>(null), urls = useRef(new Map<string, number>());
  const close = (restoreFocus = false) => { setOpen(false); if (restoreFocus) trigger.current?.focus({ preventScroll: true }); };
  useAnchoredPopover(open, root, trigger, menu, close, { minWidth: 280, maxWidth: 320, maxHeight: 360, align: "end" });
  useLayoutEffect(() => { if (open) menu.current?.querySelector<HTMLElement>("button:not(:disabled), input")?.focus({ preventScroll: true }); }, [open]);
  useEffect(() => {
    if (!active) { pending.current?.abort(); pending.current = null; setBusy(false); setOpen(false); }
    return () => { pending.current?.abort(); pending.current = null; };
  }, [active]);
  useEffect(() => {
    const current = urls.current;
    return () => { current.forEach((timer, url) => { window.clearTimeout(timer); URL.revokeObjectURL(url); }); current.clear(); };
  }, []);

  const download = (entries: readonly OvertimeRecord[], format: "csv" | "xlsx", suffix: string) => {
    const blob = format === "xlsx"
      ? new Blob([overtimeXlsx(entries)], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" })
      : new Blob([overtimeCsv(entries)], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    urls.current.set(url, window.setTimeout(() => { URL.revokeObjectURL(url); urls.current.delete(url); }, 60000));
    const link = document.createElement("a"); link.href = url; link.download = `加班清单-${suffix}.${format}`;
    link.hidden = true; document.body.append(link); link.click(); link.remove();
    notify(`已导出 ${entries.length} 条记录`);
  };
  const downloadDay = async (day: string) => {
    if (disabled || pending.current || !active || !validDate(day)) return;
    const controller = new AbortController(); pending.current = controller; setBusy(true); close();
    try {
      // Read fresh authorized data; today's export ignores the page's year, month and search.
      const result = await overtimeApi.records(Number(day.slice(0, 4)), controller.signal);
      if (controller.signal.aborted) return;
      const entries = result.records.filter(record => record.date === day).sort((a, b) => a.person.localeCompare(b.person, "zh-CN") || a.id.localeCompare(b.id));
      if (!entries.length) { notify(`${day} 暂无可导出的加班记录`); return; }
      download(entries, "xlsx", day);
    } catch (error) {
      if (controller.signal.aborted) return;
      if (error instanceof ApiError && (error.status === 401 || error.status === 403)) void auth.refresh();
      notify(error instanceof Error ? error.message : "下载失败，请重试", true);
    } finally { if (pending.current === controller) { pending.current = null; setBusy(false); } }
  };
  const downloadFiltered = (format: "csv" | "xlsx") => {
    if (disabled || busy || !records.length) return;
    close(true);
    try { download(records, format, `${year}${month ? `-${String(month).padStart(2, "0")}` : ""}`); }
    catch (error) { notify(error instanceof Error ? error.message : "下载失败，请重试", true); }
  };

  return <div className="overtime-export" ref={root}>
    <div className="overtime-export-split">
      <button type="button" className="button overtime-export-today" aria-label="导出当日" title="一键下载今天的 Excel，不受页面筛选影响" disabled={disabled || busy} aria-busy={busy} data-loading={busy} onClick={() => void downloadDay(localDate())}><Icon name="download" /><span>导出当日</span></button>
      <button type="button" className="button overtime-export-more" aria-label="更多导出方式" title="更多导出方式" aria-haspopup="dialog" aria-expanded={open} aria-controls="overtime-export-menu" ref={trigger} disabled={disabled || busy} onClick={() => setOpen(value => !value)} onKeyDown={event => { if (event.key === "ArrowDown") { event.preventDefault(); setOpen(true); } }}><Icon name="down" /></button>
    </div>
    <div className="overtime-export-menu" id="overtime-export-menu" ref={menu} popover="manual" role="dialog" aria-label="更多导出方式" aria-hidden={!open} inert={!open}>
      <div className="overtime-export-options">
        <p>当前筛选 · {records.length} 条</p>
        <button type="button" disabled={!records.length || disabled || busy} onClick={() => downloadFiltered("xlsx")}><Icon name="sheet" /><span>下载 Excel</span></button>
        <button type="button" disabled={!records.length || disabled || busy} onClick={() => downloadFiltered("csv")}><Icon name="list" /><span>下载 CSV</span></button>
      </div>
      <form className="overtime-export-date" onSubmit={event => { event.preventDefault(); void downloadDay(date); }}>
        <label htmlFor="overtime-export-date">其他日期</label>
        <div><input id="overtime-export-date" type="date" min="1900-01-01" max="9999-12-31" required value={date} onChange={event => setDate(event.target.value)} /><button type="submit" className="button" disabled={disabled || busy || !validDate(date)} aria-label="导出所选日期">导出</button></div>
      </form>
    </div>
  </div>;
}
