import { useLayoutEffect, useState } from "react";
import "./progress-control.css";

export function ProgressControl({ value, disabled, onChange }: { value?: number; disabled: boolean; onChange: (value: number) => void }) {
  const [text, setText] = useState(value === undefined ? "" : String(value));
  useLayoutEffect(() => { setText(value === undefined ? "" : String(value)); }, [value]);
  const update = (next: number) => { setText(String(next)); onChange(next); };
  return <div className="detail-percent" data-complete={value === 100} data-disabled={disabled}>
    <label htmlFor="task-progress-percent">进度比例</label>
    <div className="detail-percent-control">
      <div className="detail-percent-range">
        <span className="detail-percent-track" aria-hidden="true"><span style={{ width: `${value ?? 0}%` }} /></span>
        <input id="task-progress-percent-range" type="range" aria-label="拖动进度比例" aria-valuetext={value === undefined ? "该阶段不适用" : `${value}%`} min={0} max={100} step={1} value={value ?? 0} disabled={disabled} onChange={event => update(Number(event.target.value))} />
      </div>
      <div className="detail-percent-number">
        <input id="task-progress-percent" type="number" min={0} max={100} step={1} inputMode="numeric" value={text} placeholder="—" disabled={disabled} onChange={event => {
          const next = event.target.value;
          setText(next);
          const parsed = Number(next);
          if (next !== "" && Number.isInteger(parsed) && parsed >= 0 && parsed <= 100) onChange(parsed);
        }} onBlur={() => {
          if (text.trim() === "" || !Number.isFinite(Number(text))) setText(value === undefined ? "" : String(value));
          else update(Math.max(0, Math.min(100, Math.round(Number(text)))));
        }} /><span aria-hidden="true">%</span>
      </div>
    </div>
  </div>;
}
