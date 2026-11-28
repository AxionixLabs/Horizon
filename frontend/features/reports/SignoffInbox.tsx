import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import type { ReportInboxEntry } from "../../../src/test-reports/types.js";
import type { WorkflowBoard } from "../../../src/release-testing/types.js";
import { platformLabel } from "../../../src/release-testing/catalog.js";
import { reportLifecycle } from "../../../src/test-reports/presentation.js";
import { PlatformIcon, ProjectLogo } from "../../shared/BrandIcon.js";
import { Icon } from "../../shared/Icon.js";
import { useAnchoredPopover } from "../../shared/useAnchoredPopover.js";
import { useReportInbox } from "./ReportInboxProvider.js";
import "./signoff-inbox.css";

const reportUrl = (report: ReportInboxEntry) => `/api/v1/test-reports/${encodeURIComponent(report.id)}/page`;
function receiptState(report: ReportInboxEntry) {
  return reportLifecycle({ approvalState: report.approvalState ?? (report.state === "invalid" ? "draft" : report.state), invalidReason: report.invalidReason });
}
function FolioMark() {
  return <svg className="signoff-mark" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 5V3h12l3 3v12h-2M3 7h11l3 3v11H3V7Zm10 0v4h4M7 14h6m-6 3h4" /></svg>;
}
function stamp(report: ReportInboxEntry): string {
  const value = report.state === "signed" ? report.signedAt : report.requestedAt ?? report.generatedAt;
  if (!value || !Number.isFinite(Date.parse(value))) return "";
  return new Intl.DateTimeFormat("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Shanghai" }).format(new Date(value));
}
function useFolder(enabled: boolean) {
  const [expanded, setOpen] = useState(false);
  const open = enabled && expanded;
  const root = useRef<HTMLDivElement>(null), trigger = useRef<HTMLButtonElement>(null), menu = useRef<HTMLDivElement>(null);
  const id = useId();
  const close = (restore = false) => { setOpen(false); if (restore) trigger.current?.focus({ preventScroll: true }); };
  useAnchoredPopover(open, root, trigger, menu, close, { minWidth: 396, maxHeight: 460, align: "end" });
  useLayoutEffect(() => { if (open) menu.current?.querySelector<HTMLElement>("a, button")?.focus({ preventScroll: true }); }, [open]);
  useEffect(() => { if (!enabled) setOpen(false); }, [enabled]);
  useEffect(() => {
    if (!open) return;
    const closeOnNavigation = () => setOpen(false);
    window.addEventListener("hashchange", closeOnNavigation);
    return () => window.removeEventListener("hashchange", closeOnNavigation);
  }, [open]);
  const onKeyDown = (event: KeyboardEvent) => {
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
    const items = [...menu.current!.querySelectorAll<HTMLElement>("a, button:not(:disabled)")];
    if (!items.length) return;
    event.preventDefault();
    const index = items.indexOf(document.activeElement as HTMLElement);
    items[event.key === "Home" ? 0 : event.key === "End" ? items.length - 1 : (index + (event.key === "ArrowDown" ? 1 : -1) + items.length) % items.length]?.focus();
  };
  return { open, setOpen, root, trigger, menu, id, close, onKeyDown };
}
function ReportRows({ reports, board, close }: { reports: ReportInboxEntry[]; board: WorkflowBoard | undefined; close(): void }) {
  const { canReview } = useReportInbox();
  return <div className="signoff-list">{reports.map(report => { const state = receiptState(report); return <a className="signoff-row" data-report-receipt={report.id} data-state={state.state} key={report.id} href={reportUrl(report)} target="_blank" rel="noopener" onClick={close}>
    <ProjectLogo project={board?.projects.find(project => project.id === report.projectId) ?? { logoDataUrl: "" }} />
    <span className="signoff-row-copy"><span className="signoff-row-project"><span title={report.projectName}>{report.projectName}</span>{report.version && <small>第 {report.version} 版</small>}</span><strong title={report.taskTitle}>{report.taskTitle}</strong>
      <span className="signoff-row-meta"><span className="signoff-platforms">{report.platforms.map(platform => <span key={platform} title={platformLabel(platform)}><PlatformIcon platform={platform} /><span>{platformLabel(platform)}</span></span>)}</span><time>{stamp(report)}</time></span>
      <span className="signoff-row-status"><span title={report.invalidReason}>{state.label}{state.notice ? ` · ${state.notice}` : report.requestedBy && report.state === "pending-signature" ? ` · ${report.requestedBy} 已申请` : ""}</span><b>{report.canSign && canReview ? "审阅报告" : "查看报告"}<Icon name="arrow" /></b></span>
    </span>
  </a>; })}</div>;
}
function ReadFailure() {
  const { error, data, loading, refresh } = useReportInbox();
  return error ? <div className="signoff-read-error" role="status"><span>{data ? "同步中断 · 已保留上次清单" : "暂时无法读取签发夹"}</span><button type="button" disabled={loading} onClick={refresh}>重试</button></div> : null;
}

export function SignoffInbox({ board }: { board?: WorkflowBoard }) {
  const inbox = useReportInbox(), folder = useFolder(inbox.canReview);
  const reports = inbox.data?.items.filter(report => report.canSign) ?? [];
  if (!inbox.canReview) return null;
  const count = inbox.data ? reports.length : undefined;
  return <div className="signoff-inbox" ref={folder.root}>
    <button type="button" className="signoff-trigger" ref={folder.trigger} data-pending={Boolean(count)} data-stale={inbox.error} aria-expanded={folder.open} aria-controls={folder.id} aria-haspopup="dialog" aria-label={`签发夹${count === undefined ? inbox.error ? "，暂不可用" : "，正在读取" : `，${count} 份待签发`}${inbox.error ? "，同步中断" : ""}`} title="签发夹" onClick={() => { folder.setOpen(!folder.open); if (!folder.open) inbox.refresh(); }}>
      <FolioMark /><span className="signoff-trigger-label">签发夹</span><span className="signoff-count" aria-hidden="true">{count === undefined ? inbox.error ? "!" : "—" : count > 99 ? "99+" : count}</span>
    </button>
    <div className="signoff-folder" ref={folder.menu} id={folder.id} popover="manual" role="dialog" aria-label="待签发报告" aria-hidden={!folder.open} inert={!folder.open} onKeyDown={folder.onKeyDown}>
      <div className="signoff-folder-head"><div><FolioMark /><strong>待签发</strong><span>{count ?? "—"}</span></div><button type="button" className="signoff-close" aria-label="收起签发夹" onClick={() => folder.close(true)}><Icon name="close" /></button></div>
      <ReadFailure />
      {reports.length ? <ReportRows reports={reports} board={board} close={() => folder.close()} /> : <div className="signoff-empty"><FolioMark /><strong>{!inbox.data ? inbox.error ? "清单暂不可用" : "正在读取…" : "暂无待签报告"}</strong>{inbox.data && <span>新申请会出现在这里</span>}</div>}
      <a className="signoff-folder-foot" href="#reports?approval=pending-signature" onClick={() => folder.close()}>查看全部报告<Icon name="arrow" /></a>
    </div>
  </div>;
}

export function TaskReportIndicator({ taskId, board }: { taskId: string; board: WorkflowBoard }) {
  const inbox = useReportInbox();
  const reports = inbox.byTask.get(taskId) ?? [];
  const multiple = reports.length > 1;
  const folder = useFolder(multiple);
  if (!reports.length) return null;
  const pending = reports.filter(report => report.state === "pending-signature");
  const report = pending[0] ?? reports.find(item => item.state === "returned" || item.state === "invalid") ?? reports[0]!;
  const state = receiptState(report), label = `报告${state.label}`;
  const hint = `${label}${state.notice ? ` · ${state.notice}` : ""}${pending.length ? ` · ${pending.length} 份` : ""}${multiple ? " · 点击选择报告" : " · 点击查看报告"}${inbox.error ? "（同步中断）" : ""}`;
  const content = <><FolioMark />{pending.length > 0 && <span className="task-report-count" aria-hidden="true">{pending.length}</span>}</>;
  return <div className="task-report-indicator" ref={folder.root} data-state={state.state} data-stale={inbox.error}>
    {multiple ? <button type="button" className="task-report-indicator-trigger" ref={folder.trigger} title={hint} aria-label={`${label}：${report.taskTitle}，${reports.length} 份报告`} aria-expanded={folder.open} aria-controls={folder.id} aria-haspopup="dialog" onClick={() => { folder.setOpen(!folder.open); if (!folder.open) inbox.refresh(); }}>{content}</button>
      : <a className="task-report-indicator-trigger" href={reportUrl(report)} target="_blank" rel="noopener" title={hint} aria-label={`${label}：${report.taskTitle}`}>{content}</a>}
    <div className="signoff-folder" ref={folder.menu} id={folder.id} popover="manual" role="dialog" aria-label="当前任务的报告" aria-hidden={!folder.open} inert={!folder.open} onKeyDown={folder.onKeyDown}>
      <div className="signoff-folder-head"><div><FolioMark /><strong>任务报告</strong><span>{reports.length}</span></div><button type="button" className="signoff-close" aria-label="收起报告清单" onClick={() => folder.close(true)}><Icon name="close" /></button></div>
      <ReadFailure /><ReportRows reports={reports} board={board} close={() => folder.close()} />
    </div>
  </div>;
}
