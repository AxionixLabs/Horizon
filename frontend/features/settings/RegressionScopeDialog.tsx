import { useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { DeliveryProject } from "../../../src/release-testing/types.js";
import { REGRESSION_SCOPE_MAX_LENGTH } from "../../../src/release-testing/project-regression.js";
import { Dialog } from "../../shared/Dialog.js";
import { useFeedback } from "../../shared/FeedbackProvider.js";
import { CloseButton } from "./PlatformDialog.js";
import "./regression-scope.css";

export function RegressionScopeDialog({ project, busy, onClose, onSave }: {
  project: DeliveryProject; busy: boolean; onClose: () => void; onSave: (content: string) => Promise<boolean>;
}) {
  const [content, setContent] = useState(project.regressionScope ?? "");
  const initial = useRef(content), confirming = useRef(false);
  const { confirm } = useFeedback();
  const input = useRef<HTMLTextAreaElement>(null);
  const close = async () => {
    if (busy || confirming.current) return;
    if (content === initial.current) { onClose(); return; }
    confirming.current = true;
    try { if (await confirm("放弃未保存的修改？", "通用回归范围尚未保存，关闭后将丢失本次编辑。", "放弃修改")) onClose(); }
    finally { confirming.current = false; }
  };
  return createPortal(<Dialog id="regression-scope-modal" titleId="regression-scope-title" className="regression-scope-dialog" backdropClassName="target-add-backdrop" initialFocus={input} onClose={close}>
    <header className="target-add-head"><div><p>{project.name}</p><h2 id="regression-scope-title">通用回归范围</h2></div><CloseButton onClick={close} disabled={busy} /></header>
    <form className="regression-scope-form" onSubmit={event => { event.preventDefault(); void onSave(content).then(saved => { if (saved) onClose(); }); }}>
      <div className="regression-scope-body"><label htmlFor="regression-scope-content">回归内容</label><p id="regression-scope-help">直接填写或粘贴内容，支持分段和换行。生成报告时自动带入，已生成的报告保持原样。</p>
        <textarea id="regression-scope-content" ref={input} value={content} maxLength={REGRESSION_SCOPE_MAX_LENGTH} disabled={busy} aria-describedby="regression-scope-help" placeholder="填写该项目每个版本都需要覆盖的通用回归范围…" onChange={event => setContent(event.target.value)} />
        <div className="regression-scope-meta"><span>留空保存后，报告将隐藏此章节</span><span>{content.length.toLocaleString()} / {REGRESSION_SCOPE_MAX_LENGTH.toLocaleString()}</span></div>
      </div>
      <footer className="regression-scope-actions"><button type="button" className="btn" onClick={close} disabled={busy}>取消</button><button type="submit" className="btn primary" disabled={busy} aria-busy={busy}>{busy ? "保存中…" : "保存范围"}</button></footer>
    </form>
  </Dialog>, document.body);
}
