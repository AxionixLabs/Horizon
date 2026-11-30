import { useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { CorrectableProgress, ReleaseCandidate } from "../../../src/release-testing/types.js";
import { WORKFLOW_PROGRESS_LABELS } from "../../../src/release-testing/types.js";
import { Dialog } from "../../shared/Dialog.js";
import { requestJson } from "../../shared/api.js";
import "./stage-correction.css";

export interface StageCorrectionSelection {
  taskId: string;
  targetId: string;
  platformLabel: string;
  fromLabel: string;
  toLabel?: string;
  progress: CorrectableProgress;
  expectedUpdatedAt: string;
}

export function StageCorrectionDialog({ selection, onSaved, onClose }: { selection: StageCorrectionSelection; onSaved: (task: ReleaseCandidate) => void; onClose: () => void }) {
  const input = useRef<HTMLTextAreaElement>(null);
  const locked = useRef(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const close = () => { if (!locked.current) onClose(); };
  const submit = async () => {
    if (locked.current) return;
    if (!reason.trim()) { setError("请填写调整原因"); input.current?.focus(); return; }
    locked.current = true; setBusy(true); setError("");
    try {
      const updated = await requestJson<ReleaseCandidate>(`/api/v1/management/tasks/${encodeURIComponent(selection.taskId)}/stage-correction`, {
        method: "POST", body: JSON.stringify({ targetId: selection.targetId, progress: selection.progress, expectedUpdatedAt: selection.expectedUpdatedAt, reason: reason.trim() }),
      });
      onSaved(updated);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "阶段调整失败，请重新读取任务"); }
    finally { locked.current = false; setBusy(false); }
  };
  return createPortal(<Dialog id="stage-correction-dialog" titleId="stage-correction-title" descriptionId="stage-correction-description" className="stage-correction-dialog" backdropClassName="stage-correction-backdrop" initialFocus={input} onClose={close}>
    <header><h2 id="stage-correction-title">调整平台阶段</h2><button className="btn" type="button" aria-label="关闭阶段调整" disabled={busy} onClick={close}>×</button></header>
    <p className="stage-correction-route"><strong>{selection.platformLabel}</strong><span>{selection.fromLabel}</span><span aria-hidden="true">→</span><strong>{selection.toLabel ?? WORKFLOW_PROGRESS_LABELS[selection.progress]}</strong></p>
    <p id="stage-correction-description">当前平台将从所选阶段重新开始，进度归零，下游完成标记失效。其他平台保留执行进度；原报告仅供历史查阅，发布前须重新生成并签发。</p>
    <form onSubmit={event => { event.preventDefault(); void submit(); }}>
      <label htmlFor="stage-correction-reason">调整原因<span>必填</span></label>
      <textarea id="stage-correction-reason" ref={input} value={reason} maxLength={500} aria-required="true" aria-describedby="stage-correction-error" disabled={busy} placeholder="说明本次跳转或回退的原因" onChange={event => { setReason(event.target.value); setError(""); }} />
      <p className="stage-correction-error" id="stage-correction-error" role="alert">{error}</p>
      <footer><button className="btn" type="button" disabled={busy} onClick={close}>取消</button><button className="btn primary" type="submit" disabled={busy}>{busy ? "正在调整" : "确认调整"}</button></footer>
    </form>
  </Dialog>, document.body);
}
