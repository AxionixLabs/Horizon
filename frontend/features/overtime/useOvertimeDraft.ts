import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { OvertimeDraftText, OvertimeDraftView } from "../../../src/overtime/draft-types.js";
import { validDate } from "../../../src/overtime/model.js";
import { createClientUuid } from "../../shared/client-id.js";
import { AI_CAPABILITIES_CHANGED } from "../../shared/ai-capabilities.js";
import { overtimeApi } from "./api.js";

export type DraftField = keyof OvertimeDraftText;
export interface DraftForm extends OvertimeDraftText {
  date: string;
  personId: string;
  disabled: boolean;
  onLock(fields: readonly DraftField[] | undefined): void;
  onFill(text: Partial<OvertimeDraftText>): void;
}
const pending = (run: OvertimeDraftView) => ["queued", "generating"].includes(run.status);
const blankFields = (form: OvertimeDraftText): DraftField[] => (["content", "outcome"] as const).filter(field => !form[field].trim());
function pause(signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const stop = () => { clearTimeout(timer); reject(signal.reason); };
    const timer = setTimeout(() => { signal.removeEventListener("abort", stop); resolve(); }, 800);
    if (signal.aborted) stop(); else signal.addEventListener("abort", stop, { once: true });
  });
}
function checkIdentity(run: OvertimeDraftView, form: DraftForm) {
  if (run.personId !== form.personId || run.date !== form.date) throw new Error("当前账号或日期已变化，请重新打开记录后起草");
}

export function useOvertimeDraft(form: DraftForm) {
  const current = useRef(form);
  useLayoutEffect(() => { current.current = form; });
  const live = useRef(true), active = useRef<AbortController | undefined>(undefined);
  const sourceRead = useRef<AbortController | undefined>(undefined);
  const request = useRef<{ key: string; run?: OvertimeDraftView; consumed?: boolean } | undefined>(undefined);
  const [enabled, setEnabled] = useState(false), [available, setAvailable] = useState("正在读取 AI 配置");
  const [phase, setPhase] = useState<"idle" | "working" | "success" | "cancelled" | "error">("idle");
  const [message, setMessage] = useState("");
  const [run, setRun] = useState<OvertimeDraftView>(), [sourcesOpen, setSourcesOpen] = useState(false), [checking, setChecking] = useState(false);
  const stopLocal = () => {
    active.current?.abort(); active.current = undefined;
    sourceRead.current?.abort(); sourceRead.current = undefined;
    current.current.onLock(undefined);
  };
  useEffect(() => { live.current = true; return () => { live.current = false; stopLocal(); }; }, []);
  useEffect(() => {
    stopLocal(); request.current = undefined;
    setRun(undefined); setPhase("idle"); setMessage(""); setSourcesOpen(false); setChecking(false);
  }, [form.date, form.personId]);
  useEffect(() => {
    let controller: AbortController | undefined;
    const refresh = () => {
      if (document.hidden) return;
      controller?.abort(); const control = new AbortController(); controller = control;
      void overtimeApi.aiStatus(control.signal).then(status => {
        if (control.signal.aborted) return;
        setEnabled(status.enabled); setAvailable(status.enabled ? "仅补空白项，请核对是否属于本次加班" : "AI 起草尚未启用");
      }).catch(() => { if (!control.signal.aborted) { setEnabled(false); setAvailable("AI 暂不可用，可继续手动填写"); } });
    };
    const storage = (event: StorageEvent) => { if (event.key === AI_CAPABILITIES_CHANGED) refresh(); };
    refresh(); window.addEventListener("focus", refresh); window.addEventListener(AI_CAPABILITIES_CHANGED, refresh);
    window.addEventListener("storage", storage); document.addEventListener("visibilitychange", refresh);
    return () => { controller?.abort(); window.removeEventListener("focus", refresh); window.removeEventListener(AI_CAPABILITIES_CHANGED, refresh);
      window.removeEventListener("storage", storage); document.removeEventListener("visibilitychange", refresh); };
  }, []);
  const cancel = () => {
    const old = request.current?.run, personId = current.current.personId;
    stopLocal(); request.current = undefined;
    setRun(undefined); setPhase("cancelled"); setMessage("已取消填入，可以继续编辑"); setSourcesOpen(false); setChecking(false);
    // Unlock immediately. An accepted POST whose response was lost can still finish remotely;
    // aborting and detaching its controller guarantees it cannot fill this form later.
    if (old && pending(old)) {
      const control = new AbortController();
      void overtimeApi.readDraft(old.id, personId, control.signal).then(latest => {
        if (pending(latest)) return overtimeApi.cancelDraft(latest.id, latest.revision, personId, control.signal);
      }).catch(() => undefined);
    }
  };
  useEffect(() => {
    if (!form.disabled) return;
    if (active.current) cancel();
    else { sourceRead.current?.abort(); setChecking(false); }
  }, [form.disabled]);

  const start = async () => {
    const initial = current.current, targets = blankFields(initial);
    if (active.current || initial.disabled || !enabled || !targets.length || !validDate(initial.date)) return;
    const control = new AbortController(); active.current = control;
    sourceRead.current?.abort(); setChecking(false); setSourcesOpen(false); setRun(undefined);
    initial.onLock(targets); setPhase("working"); setMessage("正在读取当天本人进度记录");
    // Keep an uncertain POST's key, so an explicit retry recovers it without another model call.
    if (!request.current || request.current.consumed || (request.current.run && !pending(request.current.run))) request.current = { key: createClientUuid() };
    const attempt = request.current;
    const valid = () => live.current && active.current === control && !control.signal.aborted && !current.current.disabled
      && current.current.date === initial.date && current.current.personId === initial.personId;
    try {
      let value = attempt.run ?? await overtimeApi.createDraft(initial.date, attempt.key, initial.personId, control.signal);
      for (let count = 0; count < 450; count++) {
        if (!valid()) return;
        checkIdentity(value, initial); attempt.run = value;
        if (!pending(value)) break;
        setMessage(value.status === "queued" ? "已提交，等待起草" : "正在整理加班内容与产物");
        await pause(control.signal);
        value = await overtimeApi.readDraft(value.id, initial.personId, control.signal);
      }
      if (!valid()) return;
      if (pending(value)) throw new Error("生成仍在进行，可稍后再次点击 AI 起草读取结果");
      if (value.status !== "succeeded" || !value.draft) throw new Error(value.message ?? "本次未生成草稿，可以继续手动填写");
      // Revalidate source ownership and all daily facts immediately before filling.
      value = await overtimeApi.readDraft(value.id, initial.personId, control.signal);
      if (!valid()) return;
      checkIdentity(value, initial); attempt.run = value;
      if (value.status !== "succeeded" || !value.draft) throw new Error(value.message ?? "来源已变化，请重新起草");
      const text: Partial<OvertimeDraftText> = {};
      for (const field of targets) if (!current.current[field].trim()) text[field] = value.draft[field];
      const filled = Object.keys(text).length;
      current.current.onFill(text); attempt.consumed = true;
      setRun(value); setPhase("success"); setMessage(filled ? `已填入 ${filled} 项，请核对后保存` : "已有内容已保留，本次未填入");
    } catch (error) {
      if (valid()) { setPhase("error"); setMessage(error instanceof Error ? error.message : "起草失败，可以继续手动填写"); }
    } finally {
      if (active.current === control) { active.current = undefined; current.current.onLock(undefined); }
    }
  };
  const toggleSources = async () => {
    if (sourcesOpen) { sourceRead.current?.abort(); setSourcesOpen(false); setChecking(false); return; }
    if (!run || active.current || checking || current.current.disabled) return;
    const control = new AbortController(); sourceRead.current?.abort(); sourceRead.current = control;
    const initial = current.current; setChecking(true);
    try {
      const latest = await overtimeApi.readDraft(run.id, initial.personId, control.signal);
      if (control.signal.aborted || !live.current || current.current.disabled) return;
      checkIdentity(latest, current.current);
      if (latest.status !== "succeeded" || !latest.draft) throw new Error(latest.message ?? "参考来源已变化，请核对填写内容");
      setRun(latest); setSourcesOpen(true);
    } catch (error) {
      if (!control.signal.aborted && live.current) { setRun(undefined); setPhase("error"); setMessage(error instanceof Error ? error.message : "参考记录暂时无法读取"); }
    } finally { if (sourceRead.current === control && live.current) setChecking(false); }
  };
  const busy = phase === "working", empty = blankFields(form).length > 0;
  return { start, cancel, toggleSources, busy, checking, sourcesOpen, sources: run?.sources ?? [], phase,
    message: message || (!empty ? "如需重新起草，请先清空要改写的一项" : available),
    canStart: !form.disabled && enabled && empty && validDate(form.date) && !busy,
    attention: enabled && empty && !form.disabled && !busy && phase === "idle" };
}
