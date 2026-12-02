import { useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { AiCapabilityView } from "../../../src/ai-settings/types.js";
import { Dialog } from "../../shared/Dialog.js";
import { useFeedback } from "../../shared/FeedbackProvider.js";
import { CloseButton } from "./PlatformDialog.js";

export function AiPromptDialog({ item, busy, onClose, onSave }: { item: AiCapabilityView; busy: boolean; onClose(): void; onSave(prompt: string): Promise<boolean> }) {
  const [prompt, setPrompt] = useState(item.prompt ?? ""), input = useRef<HTMLTextAreaElement>(null), confirming = useRef(false);
  const { confirm } = useFeedback();
  const close = async () => {
    if (busy || confirming.current) return;
    if (prompt === (item.prompt ?? "")) { onClose(); return; }
    confirming.current = true;
    try { if (await confirm("放弃提示词修改？", "关闭后，本次尚未保存的编辑将丢失。", "放弃修改")) onClose(); }
    finally { confirming.current = false; }
  };
  return createPortal(<Dialog id="ai-prompt-dialog" titleId="ai-prompt-title" className="ai-prompt-dialog" backdropClassName="target-add-backdrop" initialFocus={input} onClose={close}>
    <header className="target-add-head"><div><p>{item.name}</p><h2 id="ai-prompt-title">提示词</h2></div><CloseButton onClick={close} disabled={busy} /></header>
    <form onSubmit={event => { event.preventDefault(); if (!busy && prompt.trim()) void onSave(prompt).then(saved => { if (saved) onClose(); }); }}>
      <div className="ai-prompt-body"><label htmlFor="ai-prompt-content">写作口径</label><p id="ai-prompt-help">可调整内容侧重、语气和篇幅。保存后用于新的起草请求，正在生成的草稿保留原口径。</p>
        <textarea id="ai-prompt-content" ref={input} value={prompt} onChange={event => setPrompt(event.target.value)} maxLength={8000} disabled={busy} aria-describedby="ai-prompt-help" />
        <div className="ai-prompt-meta"><span>输出格式与访问权限由平台控制</span><span>{prompt.length.toLocaleString()} / 8,000</span></div>
      </div>
      <footer className="ai-prompt-actions"><button type="button" className="btn" onClick={close} disabled={busy}>取消</button><button type="submit" className="btn primary" disabled={busy || !prompt.trim()} aria-busy={busy} data-loading={busy || undefined}>保存提示词</button></footer>
    </form>
  </Dialog>, document.body);
}
