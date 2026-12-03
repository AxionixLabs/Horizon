import { useLayoutEffect, useRef, type ReactNode } from "react";
import type { TargetPlatform, TaskAttachmentSummary } from "../../../src/release-testing/types.js";
import { FilePicker } from "../../shared/FilePicker.js";
import { DetailList, DetailPager } from "./TaskDetailList.js";
import type { View } from "./task-detail-model.js";
import { attachmentTypes, type AttachmentKind } from "./task-detail-attachments.js";
import "./task-save-attention.css";

const pages = {
  execute: { id: "detail-execution", label: "任务摘要", countId: "" },
  requirement: { id: "detail-requirement", label: "需求内容", countId: "detail-requirement-count" },
  files: { id: "detail-file-panel", label: "提测内容", countId: "detail-file-count" },
  plan: { id: "detail-plan-panel", label: "测试方案", countId: "detail-plan-count" },
  "self-test": { id: "detail-self-test-panel", label: "自测内容", countId: "" },
  records: { id: "detail-record-panel", label: "阶段证据", countId: "detail-record-count" },
} satisfies Record<View, { id: string; label: string; countId: string }>;
const allPages = Object.keys(pages) as View[];

export function DetailNavigation({ active, counts, busy = false, testing = true, selfTesting = false, onChange }: {
  active: View;
  counts: Partial<Record<View, number>>;
  busy?: boolean;
  testing?: boolean;
  selfTesting?: boolean;
  onChange: (view: View) => void;
}) {
  const pageOrder = allPages.filter(page => page === "self-test" ? selfTesting : testing || (page !== "files" && page !== "plan"));
  return <div className="detail-tabs" role="tablist" aria-label="任务详情导航" inert={busy}>
    {pageOrder.map((view, index) => <button
      key={view}
      id={`detail-${view}-tab`}
      data-detail-tab={view}
      role="tab"
      type="button"
      aria-controls={pages[view].id}
      aria-selected={active === view}
      tabIndex={active === view ? 0 : -1}
      onClick={() => onChange(view)}
      onKeyDown={event => {
        const offset = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
        if (!offset && event.key !== "Home" && event.key !== "End") return;
        event.preventDefault();
        const nextIndex = event.key === "Home" ? 0 : event.key === "End" ? pageOrder.length - 1 : (index + offset + pageOrder.length) % pageOrder.length;
        const next = pageOrder[nextIndex]!;
        onChange(next);
        document.getElementById(`detail-${next}-tab`)?.focus({ preventScroll: true });
      }}
    >{view === "records" && selfTesting ? "阶段记录" : pages[view].label}{counts[view] !== undefined && <small id={pages[view].countId} title={String(counts[view])}>{counts[view]}</small>}</button>)}
  </div>;
}

export function DetailPage({ view, active, children, footer, platformSelector, platform, label }: { label?: string; view: View; active: View; children: ReactNode; footer?: ReactNode; platformSelector?: ReactNode; platform?: TargetPlatform }) {
  const page = pages[view];
  const scrollRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (active === view && scrollRef.current) scrollRef.current.scrollTop = 0;
  }, [active, view]);
  return <section
    className="detail-page"
    id={page.id}
    data-detail-view={view}
    role="tabpanel"
    aria-label={label ?? page.label}
    aria-labelledby={`detail-${view}-tab`}
    hidden={active !== view}
  >
    <div className="detail-page-scroll" ref={scrollRef}>
      <div className="detail-page-heading"><h3>{label ?? page.label}</h3></div>
      {active === view && platformSelector}
      {platform ? <div className="detail-page-body detail-platform-surface" data-platform-kind={platform}>{children}</div> : children}
    </div>
    {footer && <div className="detail-page-footer">{footer}</div>}
  </section>;
}

export function DetailTextField({ id, label, value, placeholder, disabled, maxLength, onChange }: {
  id: string;
  label: string;
  value: string;
  placeholder: string;
  maxLength?: number;
  disabled: boolean;
  onChange: (value: string) => void;
}) {
  return <label className="detail-textarea-label" htmlFor={id}>
    {label}
    <textarea id={id} maxLength={maxLength} value={value} placeholder={placeholder} disabled={disabled} onChange={event => onChange(event.target.value)} />
  </label>;
}

export function DetailInput({ id, label, value, placeholder, type = "text", disabled, action, onChange }: {
  id: string;
  label: string;
  value: string;
  placeholder?: string;
  type?: "text" | "url" | "date";
  disabled: boolean;
  action?: ReactNode;
  onChange: (value: string) => void;
}) {
  return <label className="detail-input-label" htmlFor={id}>
    {label}
    <span className={`detail-input-control${action ? " has-action" : ""}`}>
      <input id={id} type={type} max={type === "date" ? "9999-12-31" : undefined}
        value={value} placeholder={placeholder} disabled={disabled} onChange={event => onChange(event.target.value)} />
      {action}
    </span>
  </label>;
}

interface AttachmentPageProps {
  kind: AttachmentKind;
  selectedFiles: File[];
  items: TaskAttachmentSummary[];
  page: number;
  disabled: boolean;
  onFiles: (files: File[]) => void;
  onUpload: () => void;
}

export function DetailAttachmentPage({ active, onPage, children, platformSelector, platform, ...attachments }: AttachmentPageProps & { active: View; onPage: (page: number) => void; children: ReactNode; platformSelector?: ReactNode; platform?: TargetPlatform }) {
  const config = attachmentTypes[attachments.kind];
  return <DetailPage view={config.view} active={active} platformSelector={platformSelector} platform={platform} footer={<DetailPager kind="files" listId={config.listId} ariaLabel={config.pageLabel}
    count={attachments.items.length} page={attachments.page} onPage={onPage} />}>
    {children}
    <DetailAttachments {...attachments} />
  </DetailPage>;
}

function DetailAttachments({ kind, selectedFiles, items, page, disabled, onFiles, onUpload }: AttachmentPageProps) {
  const config = attachmentTypes[kind];
  return <>
    <div className="detail-library-head detail-attachment-head"><h3>附件上传</h3><small>可选择或拖入文件，可一次上传多个</small></div>
    <div className="detail-upload">
      <FilePicker id={config.inputId} summaryId={config.summaryId} ariaLabel={config.ariaLabel}
        multiple files={selectedFiles} accept={config.accept} disabled={disabled} onChange={onFiles} />
      <button className={`detail-button${selectedFiles.length && !disabled ? " upload-needs-attention" : ""}`} id={config.buttonId} type="button" disabled={disabled || !selectedFiles.length} onClick={onUpload}>上传</button>
    </div>
    <DetailList kind="files" listId={config.listId} items={items} page={page} emptyTitle={config.emptyTitle} />
  </>;
}
