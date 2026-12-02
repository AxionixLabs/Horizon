import { useEffect, useRef, useState } from "react";
import type { AiCapabilityView } from "../../../src/ai-settings/types.js";
import { useAuth } from "../../app/auth.js";
import { aiCapabilitiesApi, AI_CAPABILITIES_CHANGED, notifyAiCapabilitiesChanged } from "../../shared/ai-capabilities.js";
import { useFeedback } from "../../shared/FeedbackProvider.js";
import { SettingsSection } from "./SettingsSection.js";
import { AiPromptDialog } from "./AiPromptDialog.js";
import "./ai-capabilities-settings.css";

function CapabilityRows({ active }: { active: boolean }) {
  const { permissions } = useAuth(), { notify } = useFeedback();
  const [items, setItems] = useState<AiCapabilityView[]>(), [error, setError] = useState(false), [busy, setBusy] = useState("");
  const [editing, setEditing] = useState<AiCapabilityView>();
  useEffect(() => { if (!active) setEditing(undefined); }, [active]);
  const lock = useRef(false), sequence = useRef(0), alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; sequence.current++; }; }, []);
  const read = async (signal?: AbortSignal) => {
    if (lock.current) return;
    const request = ++sequence.current;
    try { const result = await aiCapabilitiesApi.list(signal); if (alive.current && request === sequence.current) { setItems(result.capabilities); setError(false); } }
    catch { if (alive.current && !signal?.aborted && request === sequence.current) setError(true); }
  };
  useEffect(() => {
    if (!active) return;
    const control = new AbortController(), refresh = () => { if (!document.hidden) void read(control.signal); };
    const storage = (event: StorageEvent) => { if (event.key === AI_CAPABILITIES_CHANGED) refresh(); };
    refresh(); window.addEventListener("focus", refresh); window.addEventListener("storage", storage);
    return () => { control.abort(); window.removeEventListener("focus", refresh); window.removeEventListener("storage", storage); };
  }, [active]);
  const change = async (item: AiCapabilityView, prompt?: string): Promise<boolean> => {
    if (lock.current || !active || !permissions.includes("settings:write")) return false;
    if (prompt === undefined && !item.enabled && item.supportsPrompt && !item.prompt) { setEditing({ ...item, enabled: true }); return false; }
    lock.current = true; ++sequence.current; setBusy(item.id);
    try {
      const saved = await aiCapabilitiesApi.update(item.id, prompt === undefined ? !item.enabled : item.enabled, item.revision, prompt);
      if (alive.current) { setItems(values => values?.map(value => value.id === saved.id ? saved : value)); setError(false); }
      notifyAiCapabilitiesChanged(); notify(prompt === undefined ? `${saved.name}已${saved.enabled ? "开启" : "关闭"}` : "提示词已保存"); return true;
    } catch (cause) {
      notify(cause instanceof Error ? cause.message : "配置未保存，请重试", true);
      lock.current = false; await read();
      return false;
    } finally { lock.current = false; if (alive.current) setBusy(""); }
  };
  return <div className="ai-capabilities-list">
    {!items && <div className="ai-capabilities-placeholder">{error ? <><span>暂时无法读取 AI 能力</span><button type="button" className="btn" onClick={() => void read()}>重新读取</button></> : <span role="status">正在读取配置</span>}</div>}
    {items?.map(item => <div className="ai-capability-row" key={item.id} data-capability={item.id}>
      <div className="ai-capability-copy"><div className="ai-capability-heading"><h3 id={`ai-capability-${item.id}`}>{item.name}</h3><span>{item.category}</span></div><p id={`ai-capability-help-${item.id}`}>{item.description}{!item.available && " AI 服务暂未就绪。"}</p></div>
      <div className="ai-capability-control">{item.supportsPrompt && <button type="button" className="btn ai-prompt-edit" disabled={!active || Boolean(busy) || !permissions.includes("settings:write")} onClick={() => setEditing(item)}>提示词</button>}<span aria-hidden="true">{item.enabled ? "已开启" : "已关闭"}</span><button type="button" role="switch" className="ai-capability-switch" aria-checked={item.enabled} aria-labelledby={`ai-capability-${item.id}`} aria-describedby={`ai-capability-help-${item.id}`} aria-busy={busy === item.id} disabled={!active || Boolean(busy) || !permissions.includes("settings:write")} onClick={() => void change(item)}><i aria-hidden="true" /></button></div>
    </div>)}
    {items && error && <button type="button" className="ai-capabilities-retry" onClick={() => void read()}>刷新未完成，点击重新读取</button>}
    {items?.length === 0 && <div className="ai-capabilities-placeholder">暂未接入 AI 能力</div>}
    {editing && active && <AiPromptDialog item={editing} busy={Boolean(busy)} onClose={() => setEditing(undefined)} onSave={prompt => change(editing, prompt)} />}
  </div>;
}
export function AiCapabilitiesSettings({ active }: { active: boolean }) {
  return <SettingsSection id="ai-capabilities" title="AI 能力" description="按能力独立开启，修改后立即生效">
    {open => <CapabilityRows active={active && open} />}
  </SettingsSection>;
}
