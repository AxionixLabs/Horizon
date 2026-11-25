import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { ReleaseCandidate, WorkflowBoard } from "../../../src/release-testing/types.js";
import { platformLabel } from "../../../src/release-testing/catalog.js";
import { Dialog } from "../../shared/Dialog.js";
import { Icon } from "../../shared/Icon.js";
import { PlatformIcon } from "../../shared/BrandIcon.js";
import { ReleaseReportView } from "../reports/ReleaseReportView.js";
import { targetsForTask, taskProgressLabel } from "./board-model.js";
import type { TaskReportState } from "./use-task-report.js";

interface Props {
  task: ReleaseCandidate;
  board: WorkflowBoard;
  state: TaskReportState;
  unsaved: boolean;
  disabled: boolean;
  onBack: () => void;
  onGenerate: () => Promise<void>;
  onUpdated: () => Promise<void>;
}

export function TaskReportPanel({ task, board, state, unsaved, disabled, onBack, onGenerate, onUpdated }: Props) {
  const { report, signatures, signed, approvalLabel, operation, loading, error, loadFailed, eligible, signBlocked } = state;
  const [confirming, setConfirming] = useState(false);
  const [celebration, setCelebration] = useState(false);
  const [feedback, setFeedback] = useState("");
  const [downloading, setDownloading] = useState(false);
  const downloadPending = useRef(false);
  const back = useRef<HTMLButtonElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const signButton = useRef<HTMLButtonElement>(null);
  const confirmation = useRef("");
  const targets = targetsForTask(board, task);
  const unmet = targets.filter(target => task.targetProgress?.[target.id]?.currentProgress !== "release-flow");
  const locked = disabled || unsaved || Boolean(operation) || loading || loadFailed;
  const stale = Boolean(report?.signingBlockedReason);
  const reportPlatforms = report?.model.platformResults ?? targets.map(target => ({ targetId: target.id, platform: target.platform }));
  const message = loadFailed
    ? `报告状态读取失败：${error}`
    : error || report?.signingBlockedReason || (unsaved ? "有未保存的修改或未上传附件，请返回任务处理后再生成或签发" : "");
  const feedbackMessage = stale
    ? report?.signingBlockedReason
    : feedback || (!report && eligible && !state.canGenerate ? "等待有权限的人员生成报告" : signed ? task.releaseState === "launched" ? "任务已上线" : "双签完成 · 待发布" : signBlocked && report ? signBlocked : "");
  useEffect(() => { back.current?.focus({ preventScroll: true }); }, []);
  useEffect(() => { setFeedback(""); }, [report?.id, report?.approvalState, signatures.length, stale]);
  useEffect(() => { if (stale) setCelebration(false); }, [stale]);
  useEffect(() => { if (signed || signBlocked) setConfirming(false); }, [signed, signBlocked]);
  useEffect(() => {
    if (confirming && confirmation.current !== `${report?.id}:${report?.fingerprint}`) {
      setConfirming(false); setFeedback("报告已更新，请重新查看后签发");
    }
  }, [confirming, report?.id, report?.fingerprint]);

  const sign = async () => {
    if (locked || confirmation.current !== `${report?.id}:${report?.fingerprint}`) return;
    const next = await state.sign();
    if (!next) { setConfirming(false); await state.reload(); return; }
    setConfirming(false);
    setFeedback(next.approvalState === "signed" ? "双签完成，任务已进入待发布" : "签发已保存，等待另一位签发");
    if (next.approvalState === "signed" && !next.signingBlockedReason) setCelebration(true);
    try { await onUpdated(); } catch { setFeedback("签发已保存，任务状态刷新失败，请重试刷新"); }
  };

  const download = async (format: "docx" | "md") => {
    if (!report || downloadPending.current) return;
    downloadPending.current = true; setDownloading(true); setFeedback("");
    try {
      const response = await fetch(`/api/v1/test-reports/${encodeURIComponent(report.id)}/download?format=${format}`, { signal: AbortSignal.timeout(60000) });
      if (!response.ok) throw new Error("下载失败，请稍后重试");
      const url = URL.createObjectURL(await response.blob());
      const anchor = document.createElement("a");
      anchor.href = url; anchor.download = `测试报告-${report.id.slice(0, 8)}.${format}`; anchor.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch { setFeedback("下载失败，请稍后重试"); }
    finally { downloadPending.current = false; setDownloading(false); }
  };

  return <section id="task-report-view" className="task-report-workspace" aria-labelledby="task-report-title" aria-busy={Boolean(operation)}>
    <div className="task-report-heading">
      <div className="task-report-heading-line"><button type="button" ref={back} className="task-report-back" onClick={onBack}><Icon name="arrow" />返回任务</button><h3 id="task-report-title">测试报告</h3><span className="task-report-approval">{report ? approvalLabel : operation === "generate" ? "正在生成…" : ""}</span></div>
      <div className="task-report-platforms" aria-label="报告覆盖平台">{reportPlatforms.map(target => <span key={target.targetId}><PlatformIcon platform={target.platform} />{platformLabel(target.platform)}</span>)}</div>
    </div>
    <div className="task-report-body">
      {report && <div className="task-report-proof">
        <div className="detail-report-signatures" aria-label="报告签发状态">{(["admin", "super_admin"] as const).map(role => {
          const signature = signatures.find(item => item.role === role);
          return <div className={`detail-report-signature${signature ? " is-complete" : ""}`} key={role}><span className="detail-report-signature-mark" aria-hidden="true">{signature ? "✓" : "·"}</span><div><strong>{role === "admin" ? "管理员" : "超管"}</strong><small>{signature ? signature.displayName : "等待签发"}</small></div></div>;
        })}</div>
        <p>生成于 {new Date(report.generatedAt).toLocaleString("zh-CN", { hour12: false })}<span>报告指纹 {report.fingerprint.slice(0, 10)}</span></p>
      </div>}
      {message && <div className="task-report-message" role={error || stale ? "alert" : "status"}>{message}{loadFailed && <button className="detail-button" type="button" disabled={loading || Boolean(operation)} onClick={() => void state.reload()}>重新读取</button>}</div>}
      {report ? <ReleaseReportView report={report} embedded /> : <div className="task-report-empty">
        <Icon name="report" />
        <h4>{operation === "generate" ? "正在汇总全部平台" : loadFailed ? "暂时无法读取报告" : eligible ? "全部平台已完成内测" : "全部平台完成内测后生成报告"}</h4>
        <p>{operation === "generate" ? "生成完成后可查看并签发" : eligible ? "报告包含当前任务的全部适配平台" : "在总览推进至待签发后，会自动生成报告"}</p>
        {!eligible && unmet.length > 0 && <ul>{unmet.map(target => <li key={target.id}><span>{platformLabel(target.platform)}</span><span>{taskProgressLabel(board, task.targetProgress?.[target.id] ?? task)}</span></li>)}</ul>}
      </div>}
    </div>
    <footer className="task-report-footer">
      <div className={`task-report-downloads${report ? "" : " is-placeholder"}`} aria-hidden={!report}>
        {report ? <><button className="detail-button" type="button" disabled={downloading} onClick={() => void download("docx")}>下载 Word</button><button className="detail-button" type="button" disabled={downloading} onClick={() => void download("md")}>Markdown</button></>
          : <><span className="detail-button">下载 Word</span><span className="detail-button">Markdown</span></>}
      </div>
      <p className="task-report-feedback" role="status">{feedbackMessage}</p>
      {(!report || stale) && eligible ? <button id="generate-test-report" className="detail-button primary" type="button" aria-busy={operation === "generate"} disabled={!state.canGenerate || locked} onClick={() => void onGenerate()}>{operation === "generate" ? "正在生成…" : stale ? "重新生成报告" : state.generationFailed ? "重试生成" : "生成测试报告"}</button>
        : report && !signed ? <button id="sign-test-report" className="detail-button primary" type="button" ref={signButton} aria-busy={operation === "sign"} disabled={locked || Boolean(signBlocked)} title={unsaved ? "请先保存任务修改" : signBlocked} onClick={() => { confirmation.current = `${report.id}:${report.fingerprint}`; setConfirming(true); }}>{operation === "sign" ? "正在签发…" : signBlocked === "你已签发" ? "你已签发" : "签发测试报告"}</button> : null}
    </footer>
    {confirming && report && createPortal(<Dialog id="report-signoff" titleId="report-signoff-title" className="report-signoff-dialog" backdropClassName="report-signoff-backdrop" initialFocus={cancel} returnFocus={signButton.current} onClose={() => { if (!operation) setConfirming(false); }}>
      <div className="report-signoff-emblem"><Icon name="shield" /></div><h3 id="report-signoff-title">签发测试报告</h3>
      <p>签发当前报告的全部平台结果。管理员与超管均签发后，任务进入待发布。</p>
      <div className="report-signoff-proof"><span>报告指纹</span><strong>{report.fingerprint.slice(0, 16)}</strong></div>
      <div className="report-signoff-actions"><button ref={cancel} className="detail-button" type="button" disabled={Boolean(operation)} onClick={() => setConfirming(false)}>取消</button><button className="detail-button primary" type="button" disabled={locked || Boolean(signBlocked)} onClick={() => void sign()}>{operation === "sign" ? "正在签发…" : "确认签发"}</button></div>
    </Dialog>, document.body)}
    {celebration && createPortal(<Dialog id="report-seal" titleId="report-seal-title" className="report-seal-dialog" backdropClassName="report-seal-backdrop" onClose={() => setCelebration(false)}>
      <div className="report-seal-ring" aria-hidden="true"><span>双签<br />完成</span></div><h3 id="report-seal-title">报告已签发</h3><p>任务已进入待发布，发布完成后再确认已上线</p><button className="detail-button primary" type="button" onClick={() => setCelebration(false)}>知道了</button>
    </Dialog>, document.body)}
  </section>;
}
