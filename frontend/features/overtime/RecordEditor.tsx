import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { hours, minimumDurationError, minutes, periodFromDuration, timeResult, validateRecord } from "../../../src/overtime/model.js";
import type { OvertimeRecord, Period } from "../../../src/overtime/types.js";
import { useFeedback } from "../../shared/FeedbackProvider.js";
import { OvertimeDialog } from "./OvertimeDialog.js";
import { OvertimeIcon as Icon } from "./OvertimeIcon.js";
import { overtimeApi } from "./api.js";
import { DraftAssistant } from "./DraftAssistant.js";
import type { DraftField } from "./useOvertimeDraft.js";
import { OvertimeDatePicker } from "./OvertimeDatePicker.js";

function openTimePicker(input: HTMLInputElement) {
  try { input.showPicker?.(); } catch { input.focus(); }
}

export function RecordEditor({ initial, viewerId, canDelete, records, active, onClose, onSaved, onRemoved }: {
  initial: OvertimeRecord; viewerId: string; canDelete: boolean; records: OvertimeRecord[]; active: boolean;
  onClose: () => void; onSaved: (record: OvertimeRecord) => void; onRemoved: (record: OvertimeRecord) => void;
}) {
  const [draft, setDraft] = useState(() => ({ ...initial, periods: initial.periods.length ? structuredClone(initial.periods) : [{ start: "18:45", end: "", nextDay: false }] }));
  const [error, setError] = useState(""), [busy, setBusy] = useState(false), [confirmation, setConfirmation] = useState<"discard" | "delete">();
  const [timeTouched, setTimeTouched] = useState(initial.revision > 0);
  const [aiFields, setAiFields] = useState<readonly DraftField[]>();
  const aiLock = useRef<readonly DraftField[] | undefined>(undefined);
  const [arrival, setArrival] = useState<{ id: number; fields: DraftField[] }>({ id: 0, fields: [] });
  const busyRef = useRef(false), alive = useRef(true), { notify } = useFeedback();
  const cancelConfirmation = useRef<HTMLButtonElement>(null), closeButton = useRef<HTMLButtonElement>(null);
  const previousConfirmation = useRef<typeof confirmation>(undefined);
  useLayoutEffect(() => {
    if (confirmation) cancelConfirmation.current?.focus({ preventScroll: true });
    else if (previousConfirmation.current) (previousConfirmation.current === "delete" ? document.getElementById("delete-record") : closeButton.current)?.focus({ preventScroll: true });
    previousConfirmation.current = confirmation;
  }, [confirmation]);
  const writable = initial.personId === viewerId, baseline = useRef(JSON.stringify(draft));
  const removable = canDelete && initial.revision > 0;
  const dirty = writable && JSON.stringify(draft) !== baseline.current;
  const result = timeResult(draft.periods, draft.rest), timeError = result.error ?? minimumDurationError(result.minutes);
  const saveError = validateRecord(draft, records);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  useEffect(() => { const guard = (event: BeforeUnloadEvent) => { if (dirty || busy) { event.preventDefault(); event.returnValue = ""; } }; window.addEventListener("beforeunload", guard); return () => window.removeEventListener("beforeunload", guard); }, [dirty, busy]);
  const close = () => { if (busyRef.current) return; if (confirmation) setConfirmation(undefined); else if (dirty) setConfirmation("discard"); else onClose(); };
  const discard = () => { if (!busyRef.current) onClose(); };
  const change = <K extends keyof OvertimeRecord>(key: K, value: OvertimeRecord[K]) => {
    if (!writable || busyRef.current || (aiLock.current && (key === "date" || aiLock.current.some(field => field === key)))) return;
    if (key === "periods") setTimeTouched(true);
    setDraft(current => ({ ...current, [key]: value })); setError("");
  };
  const changePeriod = (index: number, patch: Partial<Period>) => {
    const periods = draft.periods.map((period, i) => {
      if (i !== index) return period;
      const next = { ...period, ...patch };
      if (("start" in patch || "end" in patch) && (minutes(next.end) ?? -1) > (minutes(next.start) ?? 1440)) next.nextDay = false;
      return next;
    });
    change("periods", periods);
  };
  const save = async () => {
    if (!writable || busyRef.current || confirmation || aiLock.current) return;
    setTimeTouched(true);
    const message = validateRecord(draft, records);
    if (message) { setError(message); return; }
    busyRef.current = true; setBusy(true); setError("");
    try { const record = await overtimeApi.save(draft); if (alive.current) { onSaved(record); notify("加班记录已保存"); } }
    catch (error) { if (alive.current) setError(error instanceof Error ? error.message : "保存失败，请重新读取确认后再试"); }
    finally { busyRef.current = false; if (alive.current) setBusy(false); }
  };
  const remove = async () => {
    if (!removable || busyRef.current || confirmation !== "delete") return;
    busyRef.current = true; setBusy(true); setError("");
    try { await overtimeApi.remove(initial, viewerId); if (alive.current) { onRemoved(initial); notify("加班记录已删除"); } }
    catch (error) { if (alive.current) { setError(error instanceof Error ? error.message : "删除失败，请重新读取确认后再试"); setConfirmation(undefined); } }
    finally { busyRef.current = false; if (alive.current) setBusy(false); }
  };
  // Switching modules retains the draft, but its portal must not cover other pages.
  if (!active) return null;
  return <OvertimeDialog id="overtime-record" className="record-dialog" onClose={close}>
    <form id="record-form" noValidate onSubmit={event => { event.preventDefault(); void save(); }}>
      <header className="drawer-heading"><h2 id="overtime-record-title">{!writable ? "查看记录" : initial.revision ? "编辑记录" : "填写记录"}</h2><button ref={closeButton} type="button" className="icon-button" aria-label="关闭记录" title={writable ? "放弃填写并关闭" : "关闭记录"} disabled={busy} onClick={discard}><Icon name="close" /></button></header>
      <div className="drawer-scroll">
        {error && <div className="form-error" role="alert">{error}</div>}
        {!writable && <p className="read-only-note">内容由本人填写。</p>}
        <fieldset disabled={!writable || busy || Boolean(confirmation)} className="record-fields">
          <div className="fields record-meta form-section"><div className="field record-date"><label htmlFor="entry-date">日期</label><OvertimeDatePicker id="entry-date" value={draft.date} disabled={!writable || busy || Boolean(confirmation) || Boolean(aiFields)} onChange={date => change("date", date)} /></div><div className="field"><span>人员</span><div className="record-identity"><Icon name="person" /><span id="entry-person" title={draft.person}>{draft.person}</span></div></div><div className="field duration-field"><span>加班时间</span><div className="record-duration"><div className="net-time" aria-live="polite"><strong><span className="duration-value" key={hours(result.minutes)}>{hours(result.minutes)}</span></strong><span>小时</span></div></div></div></div>
          {writable && <DraftAssistant date={draft.date} personId={initial.personId} content={draft.content} outcome={draft.outcome} disabled={busy || Boolean(confirmation)}
            onLock={fields => { aiLock.current = fields; setAiFields(fields); }} onFill={text => {
            if (busyRef.current || !aiLock.current) return;
            const fields = aiLock.current.filter(field => text[field] !== undefined);
            setDraft(current => ({ ...current,
              content: fields.includes("content") && !current.content.trim() ? text.content! : current.content,
              outcome: fields.includes("outcome") && !current.outcome.trim() ? text.outcome! : current.outcome,
            }));
            setArrival(current => ({ id: current.id + 1, fields }));
          }} />}
          <div className="fields record-notes form-section">{(["content", "outcome"] as const).map(field => <label className="field" key={field}><span>{field === "content" ? "加班内容" : "加班产物"}</span>
            <span className="draft-input" data-working={aiFields?.includes(field) || undefined}>
              <textarea id={`entry-${field}`} required rows={4} maxLength={field === "content" ? 10000 : 20000}
                readOnly={aiFields?.includes(field)} aria-busy={aiFields?.includes(field) || false}
                placeholder={field === "content" ? "这次加班做了什么" : "完成了什么，产出了哪些结果"}
                value={draft[field]} onChange={event => change(field, event.target.value)} />
              {arrival.fields.includes(field) && <span key={arrival.id} className="draft-field-arrival" aria-hidden="true" />}
            </span></label>)}</div>
          <section className="form-section time-section">{draft.periods.map((period, index) => <div className="period-row" key={index}><label className="field"><span>开始时间</span><input type="time" required aria-label={`开始时间${index ? index + 1 : ""}`} aria-describedby="time-hint" aria-invalid={timeTouched && Boolean(timeError)} value={period.start} onClick={event => openTimePicker(event.currentTarget)} onChange={event => changePeriod(index, { start: event.target.value })} /></label><span className="period-dash" aria-hidden="true">—</span><label className="field"><span>结束时间</span><input type="time" required aria-label={`结束时间${index ? index + 1 : ""}`} aria-describedby="time-hint" aria-invalid={timeTouched && Boolean(timeError)} value={period.end} onClick={event => openTimePicker(event.currentTarget)} onChange={event => changePeriod(index, { end: event.target.value })} /></label><label className="next-day"><input type="checkbox" checked={period.nextDay} onChange={event => changePeriod(index, { nextDay: event.target.checked })} />次日</label></div>)}
            {writable && draft.periods.length === 1 && <div className="duration-shortcuts" aria-label="快速填写时长">{[60, 90, 120, 150, 180, 210].map(duration => <button key={duration} type="button" aria-pressed={result.minutes === duration} onClick={() => {
              const period = draft.periods[0]!;
              if (result.minutes === duration) change("periods", [{ ...period, end: "", nextDay: false }]);
              else { const next = periodFromDuration(period.start || "18:45", duration, draft.rest); if (next) change("periods", [next]); }
            }}>{duration / 60} 小时</button>)}</div>}
            <p id="time-hint" aria-live="polite" className={`field-hint${timeTouched && timeError ? " time-error" : ""}`}>{(timeTouched && timeError) || `18:15—18:45 自动扣除${result.automaticRestMinutes ? `，本次已扣 ${result.automaticRestMinutes} 分钟` : "，不足 1 小时不能保存"}`}{draft.rest > 0 && `；另扣休息 ${draft.rest} 分钟`}</p>
          </section>
        </fieldset>
      </div>
      <footer className="drawer-footer">{confirmation ? <div className="confirm-actions"><span>{confirmation === "delete" ? `删除 ${initial.person} 在 ${initial.date} 的加班记录？此操作无法撤销。` : "当前修改尚未保存，是否放弃？"}</span><button ref={cancelConfirmation} type="button" className="button secondary" disabled={busy} onClick={() => setConfirmation(undefined)}>{confirmation === "delete" ? "取消删除" : "继续填写"}</button><button type="button" className="button primary" disabled={busy} aria-busy={busy} data-loading={busy || undefined} onClick={() => confirmation === "delete" ? void remove() : onClose()}>{confirmation === "delete" ? "确认删除" : "放弃修改"}</button></div> : <div className="normal-actions">
        {removable && <button type="button" id="delete-record" className="text-button danger" disabled={busy} onClick={() => setConfirmation("delete")}><Icon name="trash" />删除</button>}<span className="save-note" />
        <button type="button" id="cancel-record" className="button secondary" disabled={busy} onClick={close}>{writable ? "取消" : "关闭"}</button>
        {writable && <button type="submit" id="save-record" className="button primary" disabled={busy || Boolean(saveError) || Boolean(aiFields)} title={aiFields ? "请先等待起草完成或取消起草" : saveError || undefined} aria-busy={busy} data-loading={busy || undefined} aria-describedby="time-hint">保存记录</button>}
      </div>}</footer>
    </form>
  </OvertimeDialog>;
}
