import { useEffect, useId, useMemo, useRef, useState } from "react";
import { MAX_YEAR, MIN_YEAR, complete, hours, summarize } from "../../../src/overtime/model.js";
import type { OvertimeRecord, YearSummary } from "../../../src/overtime/types.js";
import { OvertimeIcon as Icon } from "./OvertimeIcon.js";
import { OvertimeDialog } from "./OvertimeDialog.js";

function Terrain({ year }: { year: number }) {
  const phase = year * .79;
  const curve = (x: number, layer: number) => 18 + layer * 18 + Math.sin(x / 150 + phase + layer * .2) * (11 + layer * .4)
    + Math.sin(x / 66 + phase * .4 + layer * .42) * 4 + Math.cos(x / 330 + layer) * 7 + Math.tanh((x - (460 + Math.sin(phase) * 180) - layer * 7) / 18) * 4;
  return <>{Array.from({ length: 6 }, (_, layer) => {
    const path = Array.from({ length: 121 }, (_, i) => `${i ? "L" : "M"}${i * 10} ${curve(i * 10, layer).toFixed(2)}`).join(" ");
    return <g key={layer}><path d={`${path} L1200 140 L0 140Z`} fill={`var(--ot-layer${layer + 1})`} />{layer === 3 && <path d={path} fill="none" stroke="var(--ot-vein)" strokeWidth="2.5" opacity=".85" />}{[1, 2].map(fine => <path key={fine} d={Array.from({ length: 61 }, (_, i) => `${i ? "L" : "M"}${i * 20} ${(curve(i * 20, layer) + fine * 3).toFixed(2)}`).join(" ")} fill="none" stroke="var(--ot-surface)" strokeWidth=".6" opacity=".16" />)}</g>;
  })}{Array.from({ length: 160 }, (_, i) => {
    const x = (i * 97.13 + year * .19) % 1200, y = curve(x, i % 6) + 4 + (i % 4) * 2;
    return <path key={i} d={`M${x.toFixed(1)} ${y.toFixed(1)}l${2 + i % 5} ${i % 2 ? .4 : -.3}`} stroke="var(--ot-surface)" strokeWidth=".6" opacity=".15" />;
  })}</>;
}
export function YearNavigation({ year, month, active, records, years, loading, onYear, onMonth }: {
  year: number; month: number; active: boolean; records: OvertimeRecord[]; years: YearSummary[]; loading: boolean; onYear: (year: number) => void; onMonth: (month: number) => void;
}) {
  const [requestedOpen, setOpen] = useState(false), [input, setInput] = useState(String(year));
  const open = active && requestedOpen;
  const terrainId = useId();
  useEffect(() => { if (!active) setOpen(false); }, [active]);
  const viewport = useRef<HTMLDivElement>(null), totals = summarize(records);
  const terrain = useMemo(() => <Terrain year={year} />, [year]);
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
    </div><div className="annual-stats" aria-label="全年汇总">{[["全年已填写时长", hours(totals.minutes), "小时"], ["已填写", totals.complete, "条"], ["待补充", totals.pending, "条"]].map(([label, value, unit]) => <div className="annual-stat" key={label}><span className="label">{label}</span><span className="value">{loading ? "—" : value}<span className="unit">{unit}</span></span></div>)}</div>
      <button className="button all-months" aria-pressed={!month} onClick={() => onMonth(0)}><Icon name="calendar" />查看全年</button></div>
    <div className="strata-viewport" ref={viewport}><div className="strata-months"><svg className="terrain-definition" aria-hidden="true"><defs><g id={terrainId}>{terrain}</g></defs></svg>{Array.from({ length: 12 }, (_, i) => {
      const entries = records.filter(record => Number(record.date.slice(5, 7)) === i + 1), total = summarize(entries);
      return <button key={i} className={`month-slice${month === i + 1 ? " selected" : ""}`} aria-label={`${i + 1} 月，${entries.length} 条记录，${hours(total.minutes)} 小时`} aria-pressed={month === i + 1} onClick={() => onMonth(i + 1)}><span className="month-top"><span><b>{String(i + 1).padStart(2, "0")}</b> 月</span><span className="month-dots">{entries.slice(0, 3).map(record => <span key={record.id} className={`month-dot${complete(record) ? "" : " pending"}`} />)}</span></span><span className="month-art" key={year} aria-hidden="true"><svg viewBox={`${i * 100} 0 100 140`} preserveAspectRatio="none"><use href={`#${terrainId}`} /></svg></span><span className="month-bottom"><span>{total.complete ? `${hours(total.minutes)} h` : "—"}</span>{total.pending > 0 && <span className="pending-count">· {total.pending} 待补充</span>}</span></button>;
    })}</div></div><div className="strata-caption"><span className="caption-mark" /><span>十二个月，一年的时间切面</span><span id="year-note">{loading ? "年度记录待载入" : `${records.length} 条记录留存在这一年`}</span></div>
  </section>{open && <OvertimeDialog id="overtime-year" className="year-dialog" onClose={() => setOpen(false)}><form onSubmit={event => { event.preventDefault(); const value = Number(input); if (Number.isInteger(value) && value >= MIN_YEAR && value <= MAX_YEAR) { onYear(value); setOpen(false); } }}><div className="dialog-heading"><h2 id="overtime-year-title">选择年份</h2><button type="button" className="icon-button" aria-label="关闭年份选择" onClick={() => setOpen(false)}><Icon name="close" /></button></div><label className="field"><span>跳转到年份</span><div className="year-input-row"><input type="number" min={MIN_YEAR} max={MAX_YEAR} step="1" required aria-label="输入年份" value={input} onChange={event => setInput(event.target.value)} /><button className="button primary">前往</button></div></label><p className="field-hint">可填写任意年份，记录按日期自动归档</p><div className="year-options">{[...new Set([year - 1, year, year + 1, ...years.map(item => item.year)])].filter(value => value >= MIN_YEAR && value <= MAX_YEAR).sort((a, b) => b - a).map(value => <button key={value} type="button" className={`year-option${value === year ? " selected" : ""}`} onClick={() => { onYear(value); setOpen(false); }}>{value}<span>{years.find(item => item.year === value)?.count ?? 0} 条记录</span></button>)}</div></form></OvertimeDialog>}</>;
}
