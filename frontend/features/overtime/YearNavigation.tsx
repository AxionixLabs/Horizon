import { useEffect, useRef, useState } from "react";
import { MAX_YEAR, MIN_YEAR, hours, summarize } from "../../../src/overtime/model.js";
import type { OvertimeRecord, YearSummary } from "../../../src/overtime/types.js";
import { OvertimeIcon as Icon } from "./OvertimeIcon.js";
import { OvertimeDialog } from "./OvertimeDialog.js";
import { TimeTerrain } from "./TimeTerrain.js";
export function YearNavigation({ year, month, active, records, years, loading, onYear, onMonth }: {
  year: number; month: number; active: boolean; records: OvertimeRecord[]; years: YearSummary[]; loading: boolean; onYear: (year: number) => void; onMonth: (month: number) => void;
}) {
  const [requestedOpen, setOpen] = useState(false), [input, setInput] = useState(String(year));
  const previousMonth = useRef(month);
  const open = active && requestedOpen;
  useEffect(() => { if (!active) setOpen(false); }, [active]);
  const viewport = useRef<HTMLDivElement>(null), totals = summarize(records);
  useEffect(() => {
    const root = viewport.current;
    if (!root) return;
    const center = () => { const selected = root.querySelector<HTMLElement>('[aria-pressed="true"]'); if (selected) root.scrollLeft += selected.getBoundingClientRect().left - root.getBoundingClientRect().left - (root.clientWidth - selected.clientWidth) / 2; };
    center(); const observer = new ResizeObserver(center); observer.observe(root); return () => observer.disconnect();
  }, [year, month]);
  return <><section className="year-panel" aria-label="年度时间导航">
    <div className="year-heading"><div className="year-navigation">
      <button className="icon-button" aria-label="上一年" disabled={year === MIN_YEAR} onClick={() => onYear(year - 1)}><Icon name="left" /></button>
      <button className="year-toggle" aria-label={`选择年份，当前 ${year} 年`} onClick={() => { setInput(String(year)); setOpen(true); }}><span id="year-number">{year}</span><span className="year-unit">年</span><Icon name="down" /></button>
      <button className="icon-button" aria-label="下一年" disabled={year === MAX_YEAR} onClick={() => onYear(year + 1)}><Icon name="right" /></button>
    </div><div className="annual-stats" aria-label="全年汇总">{[["全年加班", hours(totals.minutes), "小时"], ["记录", records.length, "条"]].map(([label, value, unit]) => <div className="annual-stat" key={label} title={label === "全年加班" ? "仅统计已填写加班内容且净时长满 1 小时的记录" : undefined}><span className="label">{label}</span><span className="value">{loading ? "—" : value}<span className="unit">{unit}</span></span></div>)}</div>
      <button className="button all-months" aria-pressed={!month} title={month ? "查看全年记录" : `取消全年，返回 ${previousMonth.current} 月`} onClick={() => {
        if (month) { previousMonth.current = month; onMonth(0); }
        else onMonth(previousMonth.current);
      }}><Icon name="calendar" />查看全年</button></div>
    <div className="strata-viewport" ref={viewport}><div className="strata-months">{Array.from({ length: 12 }, (_, i) => {
      const entries = records.filter(record => Number(record.date.slice(5, 7)) === i + 1), total = summarize(entries);
      return <button key={i} className={`month-slice${month === i + 1 ? " selected" : ""}`} aria-label={`${i + 1} 月，${entries.length} 条记录，${hours(total.minutes)} 小时`} aria-pressed={month === i + 1} onClick={() => onMonth(i + 1)}><span className="month-top"><span><b>{String(i + 1).padStart(2, "0")}</b> 月</span><span className="month-dots">{entries.slice(0, 3).map(record => <span key={record.id} className="month-dot" />)}</span></span><span className="month-art" aria-hidden="true" /><span className="month-bottom"><span>{total.complete ? `${hours(total.minutes)} h` : "—"}</span></span></button>;
    })}<TimeTerrain key={year} year={year} active={active} /></div></div><div className="strata-caption"><span className="caption-mark" /><span>十二个月，一年的时间切面</span></div>
  </section>{open && <OvertimeDialog id="overtime-year" className="year-dialog" onClose={() => setOpen(false)}><form onSubmit={event => { event.preventDefault(); const value = Number(input); if (Number.isInteger(value) && value >= MIN_YEAR && value <= MAX_YEAR) { onYear(value); setOpen(false); } }}><div className="dialog-heading"><h2 id="overtime-year-title">选择年份</h2><button type="button" className="icon-button" aria-label="关闭年份选择" onClick={() => setOpen(false)}><Icon name="close" /></button></div><label className="field"><span>跳转到年份</span><div className="year-input-row"><input type="number" min={MIN_YEAR} max={MAX_YEAR} step="1" required aria-label="输入年份" value={input} onChange={event => setInput(event.target.value)} /><button className="button primary">前往</button></div></label><p className="field-hint">可填写任意年份，记录按日期自动归档</p><div className="year-options">{[...new Set([year - 1, year, year + 1, ...years.map(item => item.year)])].filter(value => value >= MIN_YEAR && value <= MAX_YEAR).sort((a, b) => b - a).map(value => <button key={value} type="button" className={`year-option${value === year ? " selected" : ""}`} onClick={() => { onYear(value); setOpen(false); }}>{value}<span>{years.find(item => item.year === value)?.count ?? 0} 条记录</span></button>)}</div></form></OvertimeDialog>}</>;
}
