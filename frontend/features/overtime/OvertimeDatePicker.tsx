import { useLayoutEffect, useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import { localDate, MAX_YEAR, MIN_YEAR, validDate } from "../../../src/overtime/model.js";
import { useAnchoredPopover } from "../../shared/useAnchoredPopover.js";
import { OvertimeIcon as Icon } from "./OvertimeIcon.js";

const weekdays = ["一", "二", "三", "四", "五", "六", "日"];
const dateOf = (value: string) => new Date(`${value}T12:00:00Z`);
const isoDate = (date: Date) => date.toISOString().split("T")[0]!;
const weekday = (value: string) => validDate(value) ? `周${weekdays[(dateOf(value).getUTCDay() + 6) % 7]}` : "";
const dateLabel = (value: string) => `${Number(value.slice(0, 4))}年${Number(value.slice(5, 7))}月${Number(value.slice(8))}日 ${weekday(value)}`;

function inMonth(value: string, year: number, month: number) {
  const day = Math.min(Number(value.slice(8)), new Date(Date.UTC(year, month, 0)).getUTCDate());
  return isoDate(new Date(Date.UTC(year, month - 1, day, 12)));
}

/** A calendar in the dialog's top layer, so the editor's scroll area cannot clip it. */
export function OvertimeDatePicker({ id, value, disabled, onChange }: {
  id: string; value: string; disabled: boolean; onChange: (value: string) => void;
}) {
  const [open, setOpen] = useState(false), [mode, setMode] = useState<"days" | "months">("days");
  const [cursor, setCursor] = useState(() => validDate(value) ? value : localDate());
  const [yearText, setYearText] = useState(cursor.slice(0, 4));
  const root = useRef<HTMLDivElement>(null), control = useRef<HTMLDivElement>(null), popup = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null), yearInput = useRef<HTMLInputElement>(null), focusDay = useRef(false);
  const year = Number(cursor.slice(0, 4)), month = Number(cursor.slice(5, 7));
  const chosenYear = Number(yearText), validYear = /^\d{4}$/.test(yearText) && chosenYear >= MIN_YEAR && chosenYear <= MAX_YEAR;
  const close = (restoreFocus = false) => { setOpen(false); if (restoreFocus) trigger.current?.focus({ preventScroll: true }); };
  useAnchoredPopover(open, root, control, popup, close, { minWidth: 304, maxWidth: 304, maxHeight: 420, minSpace: 400, viewportFallback: true });
  useLayoutEffect(() => {
    if (!open) return;
    if (mode === "months") { yearInput.current?.focus({ preventScroll: true }); yearInput.current?.select(); }
    else if (focusDay.current) {
      const day = popup.current?.querySelector<HTMLButtonElement>(`[data-picker-date="${cursor}"]`);
      day?.focus({ preventScroll: true });
      const body = popup.current?.querySelector<HTMLElement>(".ot-date-body");
      if (day && body) {
        const bounds = day.getBoundingClientRect(), viewport = body.getBoundingClientRect();
        if (bounds.top < viewport.top) body.scrollTop += bounds.top - viewport.top - 4;
        else if (bounds.bottom > viewport.bottom) body.scrollTop += bounds.bottom - viewport.bottom + 4;
      }
      focusDay.current = false;
    }
  }, [open, mode, cursor]);
  useLayoutEffect(() => { if (disabled) setOpen(false); }, [disabled]);
  const show = () => {
    if (disabled) return;
    setCursor(validDate(value) ? value : localDate()); setMode("days"); focusDay.current = true; setOpen(true);
  };
  const choose = (date: string) => {
    if (disabled || (date && !validDate(date))) return;
    onChange(date); close(true);
  };
  const moveMonth = (offset: number) => {
    const next = new Date(Date.UTC(year, month - 1 + offset, 1, 12));
    if (next.getUTCFullYear() >= MIN_YEAR && next.getUTCFullYear() <= MAX_YEAR) setCursor(inMonth(cursor, next.getUTCFullYear(), next.getUTCMonth() + 1));
  };
  const chooseMonth = (nextMonth: number) => {
    if (!validYear) return;
    setCursor(inMonth(cursor, chosenYear, nextMonth)); setMode("days"); focusDay.current = true;
  };
  const navigate = (event: KeyboardEvent<HTMLButtonElement>, date: string) => {
    const next = dateOf(date), day = (next.getUTCDay() + 6) % 7;
    const offset = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7, Home: -day, End: 6 - day }[event.key];
    let target: string;
    if (offset !== undefined) { next.setUTCDate(next.getUTCDate() + offset); target = isoDate(next); }
    else if (event.key === "PageUp" || event.key === "PageDown") {
      const step = (event.key === "PageUp" ? -1 : 1) * (event.shiftKey ? 12 : 1);
      const nextMonth = new Date(Date.UTC(next.getUTCFullYear(), next.getUTCMonth() + step, 1, 12));
      target = inMonth(date, nextMonth.getUTCFullYear(), nextMonth.getUTCMonth() + 1);
    } else return;
    event.preventDefault();
    if (validDate(target)) { focusDay.current = true; setCursor(target); }
  };
  const first = new Date(Date.UTC(year, month - 1, 1, 12)), start = 1 - (first.getUTCDay() + 6) % 7;
  const days = Array.from({ length: 42 }, (_, index) => isoDate(new Date(Date.UTC(year, month - 1, start + index, 12))));
  const today = localDate(), invalid = Boolean(value) && !validDate(value);
  return <div ref={root} className="ot-date-picker">
    <div ref={control} className="ot-date-control" data-open={open} data-disabled={disabled} data-invalid={invalid}>
      <input id={id} type="text" value={value} disabled={disabled} required maxLength={10} placeholder="YYYY-MM-DD" autoComplete="off" spellCheck={false}
        aria-invalid={invalid || undefined} aria-describedby={`${id}-format`} onFocus={() => close()} onChange={event => onChange(event.target.value)}
        onKeyDown={event => { if (event.key === "ArrowDown" || event.key === "Enter") { event.preventDefault(); show(); } }} />
      <button ref={trigger} type="button" className="ot-date-trigger" disabled={disabled} aria-label="打开日期选择器" title="选择日期" aria-haspopup="dialog" aria-expanded={open} aria-controls={`${id}-calendar`} onClick={() => open ? close() : show()}>
        <span aria-hidden="true">{weekday(value) || "日期"}</span><Icon name="calendar" />
      </button>
    </div>
    <span id={`${id}-format`} className="ot-date-format">格式：YYYY-MM-DD；按向下键打开日历</span>
    <div ref={popup} id={`${id}-calendar`} className="ot-date-popover" popover="manual" data-dialog-popup role="dialog" aria-label="选择加班日期" aria-hidden={!open} inert={!open}>
      <div className="ot-date-heading">
        {mode === "days" ? <button type="button" className="ot-date-month-heading" aria-label="切换年月" onClick={() => { setYearText(String(year)); setMode("months"); }}>
          <span>{year} 年<Icon name="down" /></span><strong id={`${id}-month`} aria-live="polite">{month} <span>月</span></strong>
        </button> : <div className="ot-date-year-field"><label htmlFor={`${id}-year`}>年份</label><input ref={yearInput} id={`${id}-year`} type="text" inputMode="numeric" maxLength={4} value={yearText} aria-invalid={!validYear} onChange={event => setYearText(event.target.value.replace(/\D/g, ""))} onKeyDown={event => { if (event.key === "Enter") { event.preventDefault(); chooseMonth(month); } }} /></div>}
        <div className="ot-date-navigation">
          <button type="button" className="icon-button" aria-label={mode === "days" ? "上个月" : "上一年"} disabled={mode === "days" ? year === MIN_YEAR && month === 1 : !validYear || chosenYear === MIN_YEAR} onClick={() => mode === "days" ? moveMonth(-1) : setYearText(String(chosenYear - 1))}><Icon name="left" /></button>
          <button type="button" className="icon-button" aria-label={mode === "days" ? "下个月" : "下一年"} disabled={mode === "days" ? year === MAX_YEAR && month === 12 : !validYear || chosenYear === MAX_YEAR} onClick={() => mode === "days" ? moveMonth(1) : setYearText(String(chosenYear + 1))}><Icon name="right" /></button>
        </div>
      </div>
      <div className="ot-date-body">
        {mode === "days" ? <div role="grid" aria-label={`${year}年${month}月`} className="ot-date-grid">
          <div role="row" className="ot-date-week">{weekdays.map(day => <span key={day} role="columnheader">{day}</span>)}</div>
          {Array.from({ length: 6 }, (_, row) => <div key={row} role="row" className="ot-date-week">{days.slice(row * 7, row * 7 + 7).map(date => !validDate(date) ? <div role="gridcell" key={date} aria-disabled="true" /> : <div role="gridcell" key={date} aria-selected={value === date}>
            <button type="button" className="ot-date-day" data-picker-date={date} data-outside={date.slice(0, 7) !== cursor.slice(0, 7)} data-selected={value === date} aria-label={dateLabel(date)} aria-current={date === today ? "date" : undefined} title={date === today ? "今天" : undefined} tabIndex={date === cursor ? 0 : -1} onClick={() => choose(date)} onKeyDown={event => navigate(event, date)}>{dateOf(date).getUTCDate()}</button>
          </div>)}</div>)}
        </div> : <div className="ot-date-months" role="group" aria-label="选择月份">
          {Array.from({ length: 12 }, (_, index) => <button key={index} type="button" disabled={!validYear} aria-pressed={chosenYear === year && index + 1 === month} onClick={() => chooseMonth(index + 1)}>{index + 1} 月</button>)}
          <p>{validYear ? "选择月份后选择日期" : "请输入 1900—9999 年"}</p>
        </div>}
      </div>
      <div className="ot-date-footer">
        <button type="button" className="ot-date-today" onClick={() => choose(localDate())}><span>今天</span><time dateTime={today}>{Number(today.slice(5, 7))} / {Number(today.slice(8))}</time></button>
        <button type="button" disabled={!value} onClick={() => choose("")}>清除</button>
      </div>
    </div>
  </div>;
}
