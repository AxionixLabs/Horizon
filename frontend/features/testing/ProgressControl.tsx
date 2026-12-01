import { useLayoutEffect, useState } from "react";
import "./progress-control.css";

export function ProgressControl({ value, disabled, onChange }: { value?: number; disabled: boolean; onChange: (value: number) => void }) {
  const [text, setText] = useState(value === undefined ? "" : String(value));
  useLayoutEffect(() => { setText(value === undefined ? "" : String(value)); }, [value]);
  const locked = disabled || value === undefined;
  const update = (next: number) => {
    if (locked) return;
    const percent = Math.max(0, Math.min(100, Math.round(next)));
    setText(String(percent)); onChange(percent);
  };
  return <div className="detail-percent" data-complete={value === 100} data-disabled={locked}>
    <label htmlFor="task-progress-percent">进度比例</label>
    <div className="detail-percent-control">
      <button type="button" className="detail-percent-step" aria-label="进度减少 1%" title="减少 1%" disabled={locked || value === 0} onClick={() => update((value ?? 0) - 1)}>
        <svg aria-hidden="true" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"><path d="M4 8h8" /></svg>
      </button>
      <div className="detail-percent-range">
        <span className="detail-percent-track" aria-hidden="true"><span style={{ width: `${value ?? 0}%` }} /></span>
        <input id="task-progress-percent-range" type="range" aria-label="拖动进度比例" aria-valuetext={value === undefined ? "该阶段不适用" : `${value}%`} min={0} max={100} step={1} value={value ?? 0} disabled={locked} onChange={event => update(Number(event.target.value))} />
      </div>
      <button type="button" className="detail-percent-step" aria-label="进度增加 1%" title="增加 1%" disabled={locked || value === 100} onClick={() => update((value ?? 0) + 1)}>
        <svg aria-hidden="true" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"><path d="M4 8h8M8 4v8" /></svg>
      </button>
      <label className="detail-percent-number" htmlFor="task-progress-percent" title={locked ? undefined : "点击输入进度百分比"}>
        <input id="task-progress-percent" type="number" min={0} max={100} step={1} inputMode="numeric" value={text} placeholder="—" disabled={locked}
          onFocus={event => event.currentTarget.select()} onKeyDown={event => {
            if (event.key === "Enter") { event.preventDefault(); event.currentTarget.blur(); }
          }} onChange={event => {
          const next = event.target.value;
          setText(next);
          const parsed = Number(next);
          if (next !== "" && Number.isInteger(parsed) && parsed >= 0 && parsed <= 100) onChange(parsed);
        }} onBlur={() => {
          if (text.trim() === "" || !Number.isFinite(Number(text))) setText(value === undefined ? "" : String(value));
          else update(Math.max(0, Math.min(100, Math.round(Number(text)))));
        }} /><span aria-hidden="true">%</span>
      </label>
    </div>
  </div>;
}
