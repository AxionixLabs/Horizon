import { MAX_YEAR, MIN_YEAR, hours, localDate, monthCalendar, summarize, timeResult } from "../../../src/overtime/model.js";
import type { OvertimeRecord } from "../../../src/overtime/types.js";
import { OvertimeIcon as Icon } from "./OvertimeIcon.js";

export function CalendarView({ year, month, date, records, onDate, onMonth, onOpen, onNew }: {
  year: number; month: number; date: string; records: OvertimeRecord[]; onDate: (date: string) => void;
  onMonth: (year: number, month: number) => void; onOpen: (record: OvertimeRecord) => void; onNew: (date: string) => void;
}) {
  const totals = summarize(records), today = localDate();
  const cells = month ? monthCalendar(year, month, records) : [], days = cells.filter(day => day !== null);
  const selected = days.find(day => day.date === date) ?? days.find(day => day.date === today) ?? days[0];
  const entries = records.filter(record => record.date === selected?.date);
  const adjacent = (delta: number) => { const target = year * 12 + month - 1 + delta; onMonth(Math.floor(target / 12), target % 12 + 1); };
  return <div className="calendar-view"><header className="calendar-heading"><div><h2>{year} 年{month ? ` ${month} 月` : " · 全年月历"}</h2><p title="时长仅统计已填写加班内容且净时长满 1 小时的记录">{hours(totals.minutes)} 小时 · {records.length} 条记录</p></div><div className="calendar-navigation">{month > 0 && <><button className="icon-button" aria-label="上个月" disabled={year === MIN_YEAR && month === 1} onClick={() => adjacent(-1)}><Icon name="left" /></button><button className="icon-button" aria-label="下个月" disabled={year === MAX_YEAR && month === 12} onClick={() => adjacent(1)}><Icon name="right" /></button></>}<button className="text-button" onClick={() => { onMonth(Number(today.slice(0, 4)), Number(today.slice(5, 7))); onDate(today); }}>回到本月</button></div></header>
    {!month ? <div className="calendar-year">{Array.from({ length: 12 }, (_, i) => {
      const summary = summarize(records.filter(record => Number(record.date.slice(5, 7)) === i + 1));
      return <button key={i} className="calendar-month" aria-label={`查看 ${i + 1} 月月历`} onClick={() => onMonth(year, i + 1)}><span className="calendar-month-name">{String(i + 1).padStart(2, "0")} <small>月</small><Icon name="right" /></span><strong>{summary.complete ? hours(summary.minutes) : "—"}<small> 小时</small></strong><span>{summary.complete + summary.pending ? `${summary.complete + summary.pending} 条记录` : "暂无记录"}</span></button>;
    })}</div> : <div className="calendar-layout"><section className="month-board" aria-label={`${year} 年 ${month} 月月历`}><div className="calendar-weekdays" aria-hidden="true">{["一", "二", "三", "四", "五", "六", "日"].map(day => <span key={day}>{day}</span>)}</div><div className="month-grid" role="group" aria-label="选择日期">{cells.map((day, index) => day ? <button key={day.date} type="button" className={`calendar-day${day.count ? " has-records" : ""}${day.date === today ? " is-today" : ""}`} aria-label={`${day.date}，${day.count} 条记录，${hours(day.minutes)} 小时`} data-date={day.date} aria-pressed={day.date === selected?.date} aria-current={day.date === today ? "date" : undefined} tabIndex={day.date === selected?.date ? 0 : -1} onClick={() => onDate(day.date)} onKeyDown={event => {
      const offsets: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7, Home: -(index % 7), End: 6 - index % 7 };
      const offset = offsets[event.key]; if (offset === undefined) return;
      event.preventDefault(); const target = days[Math.max(0, Math.min(days.length - 1, day.day - 1 + offset))]!;
      onDate(target.date); event.currentTarget.parentElement?.querySelector<HTMLButtonElement>(`[data-date="${target.date}"]`)?.focus({ preventScroll: true });
    }}><span className="calendar-day-number">{day.day}</span><span className="calendar-day-hours">{day.complete > 0 && <>{hours(day.minutes)}<small>h</small></>}</span></button> : <span key={`blank-${index}`} className="calendar-blank" aria-hidden="true" />)}</div></section>
      <aside className="day-agenda" aria-label="选中日期的记录"><header className="day-heading"><div><h3>{month} 月 {selected?.day} 日</h3><span>{selected && new Intl.DateTimeFormat("zh-CN", { weekday: "long", timeZone: "UTC" }).format(new Date(`${selected.date}T12:00:00Z`))}</span></div><p>{entries.length} 条记录 · {hours(selected?.minutes)} 小时</p></header><div className="day-records">{entries.length ? entries.map(record => <button key={record.id} className="day-record" onClick={() => onOpen(record)}><span className="day-record-heading"><strong>{record.person}</strong><span className="day-record-hours">{hours(timeResult(record.periods, record.rest).minutes)} h</span></span><span className="day-record-content">{record.content || "待填写加班内容"}</span><span className="day-record-time">{record.periods.map(period => `${period.start}—${period.nextDay ? "次日 " : ""}${period.end}`).join(" · ") || "尚未填写时段"}<Icon name="right" /></span></button>) : <div className="day-empty"><Icon name="calendar" /><p>当天没有符合筛选的记录</p></div>}</div><footer className="day-actions"><button className="button secondary" onClick={() => selected && onNew(selected.date)}><Icon name="plus" />填写这一天</button></footer></aside>
    </div>}
  </div>;
}
