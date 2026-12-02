import { complete, durationLabel, hours, summarize, timeResult } from "../../../src/overtime/model.js";
import type { OvertimeRecord } from "../../../src/overtime/types.js";
import { OvertimeIcon as Icon } from "./OvertimeIcon.js";

export function LedgerView({ records, pageRecords, lastSaved, onOpen }: { records: OvertimeRecord[]; pageRecords: OvertimeRecord[]; lastSaved: string; onOpen: (record: OvertimeRecord) => void }) {
  const dates = [...new Set(pageRecords.map(record => record.date))];
  return <>{dates.map(date => {
    const totals = summarize(records.filter(record => record.date === date));
    return <section className="date-group" key={date} aria-label={date}><header className="date-heading"><span className="date-stamp"><strong>{date.slice(8)}</strong><span>{Number(date.slice(5, 7))} 月</span></span><span className="weekday">{new Intl.DateTimeFormat("zh-CN", { weekday: "short", timeZone: "UTC" }).format(new Date(`${date}T12:00:00Z`))}</span><span className="date-total">{hours(totals.minutes)} 小时 · {totals.complete + totals.pending} 条</span></header>
      {pageRecords.filter(record => record.date === date).map(record => {
        const done = complete(record), time = timeResult(record.periods, record.rest), period = record.periods[0], max = time.intervals?.some(item => item.end > 1440) ? 2880 : 1440;
        return <button key={record.id} className={`entry-row${record.id === lastSaved ? " updated-row" : ""}`} aria-label={`${record.person}，${date}，打开记录`} onClick={() => onOpen(record)}><span className="person-cell"><span className="avatar">{record.person.slice(-2)}</span><span className="person-name">{record.person}</span></span><span className="work-cell"><span className={`work-title${record.content ? "" : " work-empty"}`}>{record.content || "待填写加班内容"}</span><span className="work-outcome">{record.outcome}</span></span><span className="time-cell"><span className="time-label">{period ? `${period.start}—${period.nextDay ? "次日 " : ""}${period.end}${record.periods.length > 1 ? ` · ${record.periods.length} 段` : ""}` : "尚未填写时段"}</span><span className="mini-ruler" aria-hidden="true">{time.intervals?.map((interval, i) => <span key={i} className="mini-range" style={{ left: `${interval.start / max * 100}%`, width: `${(interval.end - interval.start) / max * 100}%` }} />)}</span></span><span className="hours-cell"><span><span className="hours-value" title={durationLabel(time.minutes)}>{hours(time.minutes)}</span>{time.minutes != null && <span className="hours-unit">h</span>}</span><span className={`entry-state${done ? "" : " pending"}`}>{done ? "已填写" : "待补充"}</span></span><span className="row-arrow"><Icon name="right" /></span></button>;
      })}</section>;
  })}</>;
}
