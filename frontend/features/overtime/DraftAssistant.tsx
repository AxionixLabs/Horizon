import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { OvertimeDraftText, OvertimeDraftView } from "../../../src/overtime/draft-types.js";
import { validDate } from "../../../src/overtime/model.js";
import { createClientUuid } from "../../shared/client-id.js";
import { overtimeApi } from "./api.js";
import { OvertimeIcon as Icon } from "./OvertimeIcon.js";
import { AI_CAPABILITIES_CHANGED } from "../../shared/ai-capabilities.js";

const pending = (run?: OvertimeDraftView) => run && ["queued", "generating"].includes(run.status);
function pause(signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const stop = () => { clearTimeout(timer); reject(signal.reason); };
    const timer = setTimeout(() => { signal.removeEventListener("abort", stop); resolve(); }, 800);
    if (signal.aborted) stop(); else signal.addEventListener("abort", stop, { once: true });
  });
}
export function DraftAssistant({ date, personId, content, outcome, disabled, onApply }: OvertimeDraftText & {
  date: string; personId: string; disabled: boolean; onApply(text: OvertimeDraftText, replace: boolean): void;
}) {
  const [enabled, setEnabled] = useState(false), [available, setAvailable] = useState("正在读取 AI 配置");
  const [run, setRun] = useState<OvertimeDraftView>(), [open, setOpen] = useState(false), [busy, setBusy] = useState(false);
  const [error, setError] = useState(""), [replace, setReplace] = useState(false);
  const live = useRef(true), running = useRef(false), controller = useRef<AbortController | undefined>(undefined);
  const currentRun = useRef<OvertimeDraftView | undefined>(undefined), requestId = useRef<string | undefined>(undefined);
  const trigger = useRef<HTMLButtonElement>(null);
  const restoreFocus = useRef(false);
  const currentForm = useRef({ date, personId, content, outcome, disabled, onApply });
  useLayoutEffect(() => { currentForm.current = { date, personId, content, outcome, disabled, onApply }; });
  const hasText = Boolean(content.trim() || outcome.trim()), hasEmpty = !content.trim() || !outcome.trim();
  useEffect(() => {
    let control: AbortController | undefined;
    const refresh = () => {
      if (document.hidden) return;
      control?.abort(); const current = new AbortController(); control = current;
      void overtimeApi.aiStatus(current.signal).then(status => {
        if (current.signal.aborted) return;
        setEnabled(status.enabled); setAvailable(status.enabled ? "根据本人负责或支撑任务的当天操作记录起草" : "AI 起草尚未启用");
      }).catch(() => { if (!current.signal.aborted) { setEnabled(false); setAvailable("AI 暂不可用，可继续手动填写"); } });
    };
    const storage = (event: StorageEvent) => { if (event.key === AI_CAPABILITIES_CHANGED) refresh(); };
    refresh(); window.addEventListener("focus", refresh); window.addEventListener(AI_CAPABILITIES_CHANGED, refresh);
    window.addEventListener("storage", storage); document.addEventListener("visibilitychange", refresh);
    return () => { control?.abort(); window.removeEventListener("focus", refresh); window.removeEventListener(AI_CAPABILITIES_CHANGED, refresh);
      window.removeEventListener("storage", storage); document.removeEventListener("visibilitychange", refresh); };
  }, []);
  useEffect(() => { live.current = true; return () => { live.current = false; controller.current?.abort(); }; }, []);
  useEffect(() => {
    if (!busy && restoreFocus.current) { restoreFocus.current = false; trigger.current?.focus({ preventScroll: true }); }
  }, [busy]);
  useEffect(() => {
    controller.current?.abort(); running.current = false; currentRun.current = undefined; requestId.current = undefined;
    restoreFocus.current = false;
    setRun(undefined); setOpen(false); setBusy(false); setError(""); setReplace(false);
  }, [date, personId]);
  const update = (value: OvertimeDraftView) => {
    if (value.personId !== personId || value.date !== date) {
      currentRun.current = undefined; requestId.current = undefined; setRun(undefined);
      throw new Error("当前账号或日期已变化，请重新打开记录后起草");
    }
    currentRun.current = value; setRun(value);
  };
  const collapse = () => {
    const target = trigger.current?.disabled ? trigger.current.parentElement : trigger.current;
    target?.focus({ preventScroll: true }); setOpen(false);
  };
  const start = async () => {
    if (running.current || disabled || !enabled || !validDate(date)) return;
    const control = new AbortController(); controller.current?.abort(); controller.current = control;
    running.current = true; setBusy(true); setOpen(true); setError(""); setReplace(false);
    try {
      let value = currentRun.current;
      if (!value || !pending(value)) {
        // Preserve the key after an uncertain POST response; retrying that request cannot generate twice.
        if (value) requestId.current = undefined;
        requestId.current ??= createClientUuid();
        currentRun.current = undefined; setRun(undefined);
        value = await overtimeApi.createDraft(date, requestId.current, control.signal);
      }
      for (let attempt = 0; attempt < 450; attempt++) {
        if (control.signal.aborted || !live.current) return;
        update(value);
        if (!pending(value)) return;
        await pause(control.signal);
        value = await overtimeApi.readDraft(value.id, control.signal);
      }
      setError("生成仍在进行，可稍后点击查看结果");
    } catch (cause) {
      if (!control.signal.aborted && live.current) setError(cause instanceof Error ? cause.message : "起草失败，已有填写内容已保留");
    } finally {
      if (controller.current === control && live.current) { running.current = false; setBusy(false); }
    }
  };
  const cancel = async () => {
    controller.current?.abort(); const control = new AbortController(); controller.current = control;
    running.current = true; setBusy(true); setError("");
    try {
      const current = currentRun.current;
      if (current && pending(current)) {
        const latest = await overtimeApi.readDraft(current.id, control.signal);
        const cancelled = await overtimeApi.cancelDraft(latest.id, latest.revision);
        if (!control.signal.aborted && live.current) update(cancelled);
      }
      if (!control.signal.aborted && live.current) collapse();
    } catch (cause) { if (!control.signal.aborted && live.current) setError(cause instanceof Error ? cause.message : "取消失败，请重新查看结果"); }
    finally { if (controller.current === control && live.current) { running.current = false; setBusy(false); } }
  };
  const apply = async (overwrite: boolean) => {
    if (disabled || running.current || !run?.draft || run.date !== date) return;
    const control = new AbortController(); controller.current?.abort(); controller.current = control;
    running.current = true; setBusy(true); setError("");
    try {
      const latest = await overtimeApi.readDraft(run.id, control.signal);
      if (control.signal.aborted || !live.current) return;
      const form = currentForm.current;
      if (form.disabled || form.date !== date || form.personId !== personId) return;
      update(latest);
      if (latest.status !== "succeeded" || !latest.draft || latest.date !== date) { setReplace(false); return; }
      if (overwrite && (form.content !== content || form.outcome !== outcome)) {
        setError("核对期间填写内容已变化，已保留你的修改，请再次确认替换"); setReplace(true); return;
      }
      form.onApply(latest.draft, overwrite); restoreFocus.current = true; collapse(); setReplace(false);
    } catch (cause) {
      if (!control.signal.aborted && live.current) setError(cause instanceof Error ? cause.message : "草稿暂时无法核对，请稍后重试");
    } finally { if (controller.current === control && live.current) { running.current = false; setBusy(false); } }
  };
  const phase = error ? "error" : run?.status ?? "preparing";
  const workingLabel = run?.status === "queued" ? "已提交，等待起草" : run?.status === "generating" ? "正在生成加班草稿" : "正在读取当天进度记录";
  return <section className="draft-assistant" aria-label="AI 加班草稿">
    <div className="draft-toolbar" tabIndex={-1}><button ref={trigger} type="button" className="button secondary draft-generate" disabled={disabled || busy || !enabled || !validDate(date)}
      data-attention={enabled && validDate(date) && !disabled && !busy && !open && !run && !error || undefined}
      data-loading={busy || undefined} aria-busy={busy} title={available} onClick={() => {
        if (run?.status === "succeeded" && !open) setOpen(true); else void start();
      }}><span className="draft-attention-sheen" aria-hidden="true" /><Icon name="sheet" />{pending(run) && !busy ? "查看结果" : "AI 起草"}</button></div>
    <div className="draft-preview-shell" data-open={open} aria-hidden={!open} inert={!open}><div className="draft-preview-clip"><div className="draft-preview" aria-label="AI 草稿预览">
      <div className="draft-preview-heading"><strong>草稿预览</strong><button type="button" className="text-button" disabled={disabled || (busy && !currentRun.current)} onClick={() => void cancel()}>{pending(run) ? "取消生成" : "收起"}</button></div>
      <p className="draft-explainer">依据当天本人进度记录整理，请核对是否属于本次加班。</p>
      <div className="draft-result" aria-live="polite"><div className="draft-result-content" key={phase}>
        {error ? <p className="draft-error" role="alert">{error}</p> : run?.draft ? <><strong>加班内容</strong><p>{run.draft.content}</p><strong>加班产物</strong><p>{run.draft.outcome}</p></>
          : busy ? <div className="draft-working"><span className="draft-working-mark" aria-hidden="true"><i /><i /><i /></span><p>{workingLabel}</p><small>可以继续填写，草稿完成后由你确认。</small></div>
            : <p>{run?.message ?? (run?.status === "cancelled" ? "已取消生成" : "等待草稿结果")}</p>}
      </div></div>
      <div className="draft-completion" data-ready={Boolean(run?.draft)}><div className="draft-preview-clip">{run?.draft && <>
        <details className="draft-sources"><summary>参考记录 · {run.sources.length} 条</summary><ul>{run.sources.map(source => <li key={source.id}>{source.project && `${source.project} · `}{source.task} · {source.platform}<time>{new Date(source.at).toLocaleTimeString("zh-CN", { timeZone: "Asia/Shanghai", hour: "2-digit", minute: "2-digit" })}</time></li>)}</ul></details>
        <div className="draft-actions">{replace ? <><span>替换当前两项内容？</span><button type="button" className="text-button" onClick={() => setReplace(false)}>保留原文</button><button type="button" className="button primary" disabled={disabled || busy} data-loading={busy || undefined} onClick={() => void apply(true)}>确认替换</button></>
          : <><button type="button" className="text-button" disabled={disabled || busy} onClick={() => void start()}>重新起草</button><span className="draft-action-spacer" />{hasText && <button type="button" className="text-button" disabled={disabled || busy} onClick={() => setReplace(true)}>替换两项</button>}<button type="button" className="button primary" disabled={disabled || busy || (hasText && !hasEmpty)} data-loading={busy || undefined} onClick={() => void apply(false)}>{hasText ? "只补空白" : "填入表单"}</button></>}
        </div>
      </>}</div></div>
    </div></div></div>
  </section>;
}
