import { useLayoutEffect, useRef, type ReactNode } from "react";
import type { SoftwareTarget, TaskAttachmentSummary } from "../../../src/release-testing/types.js";
import { platformLabel } from "../../../src/release-testing/catalog.js";
import { PlatformIcon } from "../../shared/BrandIcon.js";
import { FilePicker } from "../../shared/FilePicker.js";
import { DetailList, DetailPager } from "./TaskDetailList.js";
import type { View } from "./task-detail-model.js";

const pages = {
  execute: { id: "detail-execution", label: "任务摘要", title: "任务摘要", countId: "" },
  requirement: { id: "detail-requirement", label: "需求内容", title: "需求说明", countId: "detail-requirement-count" },
  files: { id: "detail-file-panel", label: "提测内容", title: "提测内容", countId: "detail-file-count" },
  plan: { id: "detail-plan-panel", label: "测试方案", title: "测试方案", countId: "detail-plan-count" },
  records: { id: "detail-record-panel", label: "阶段证据", title: "阶段证据", countId: "detail-record-count" },
} satisfies Record<View, { id: string; label: string; title: string; countId: string }>;
const pageOrder = Object.keys(pages) as View[];

export function DetailNavigation({ active, counts, onChange, overview = false }: {
  active: View;
  counts: Partial<Record<View, number>>;
  onChange: (view: View) => void;
  overview?: boolean;
}) {
  const visiblePages = overview ? pageOrder.filter(view => view === "execute" || view === "requirement") : pageOrder;
  return <div className="detail-tabs" role="tablist" aria-label="任务详情导航">
    {visiblePages.map((view, index) => <button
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
        const nextIndex = event.key === "Home" ? 0 : event.key === "End" ? visiblePages.length - 1 : (index + offset + visiblePages.length) % visiblePages.length;
        const next = visiblePages[nextIndex]!;
        onChange(next);
        document.getElementById(`detail-${next}-tab`)?.focus({ preventScroll: true });
      }}
    >{pages[view].label}{counts[view] !== undefined && <small id={pages[view].countId} title={String(counts[view])}>{counts[view]}</small>}</button>)}
  </div>;
}

export function DetailPage({ view, active, children, footer }: { view: View; active: View; children: ReactNode; footer?: ReactNode }) {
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
    aria-label={page.title}
    aria-labelledby={`detail-${view}-tab`}
    hidden={active !== view}
  >
    <div className="detail-page-scroll" ref={scrollRef}>
      <div className="detail-page-heading"><h3>{page.title}</h3></div>
      {children}
    </div>
    {footer && <div className="detail-page-footer">{footer}</div>}
  </section>;
}

export function DetailPlatforms({ targets, activeId, label, onChange, status }: {
  targets: SoftwareTarget[];
  activeId: string;
  label: string;
  onChange: (targetId: string) => void;
  status?: (target: SoftwareTarget) => string;
}) {
  if (!targets.length) return null;
  return <div className={`detail-target-switcher${status ? " detail-summary-target-switcher" : ""}`} role="tablist" aria-label={label}>
    {targets.map(target => <button
      type="button"
      key={target.id}
      className={activeId === target.id ? "is-active" : ""}
      role="tab"
      aria-selected={activeId === target.id}
      title={target.name}
      onClick={() => onChange(target.id)}
    >
      <PlatformIcon platform={target.platform} />
      <span>{platformLabel(target.platform)}</span>
      {status && <small>{status(target)}</small>}
    </button>)}
  </div>;
}

export function DetailTextField({ id, label, value, placeholder, disabled, onChange }: {
  id: string;
  label: string;
  value: string;
  placeholder: string;
  disabled: boolean;
  onChange: (value: string) => void;
}) {
  return <label className="detail-textarea-label" htmlFor={id}>
    {label}
    <textarea id={id} value={value} placeholder={placeholder} disabled={disabled} onChange={event => onChange(event.target.value)} />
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

const attachmentTypes = {
  requirement: {
    inputId: "requirement-attachment", summaryId: "requirement-file-name", buttonId: "upload-requirement", listId: "requirement-files",
    ariaLabel: "选择需求材料，可一次选择多个文件", pageLabel: "需求材料", emptyTitle: "还没有需求材料",
    accept: ".doc,.docx,.pdf,.xlsx,.xls,.zip,.png,.jpg,.jpeg,.webp,.mp4",
  },
  submission: {
    inputId: "task-attachment", summaryId: "detail-file-name", buttonId: "upload-attachment", listId: "files",
    ariaLabel: "选择附件，可一次选择多个文件", pageLabel: "提测内容", emptyTitle: "还没有提测附件",
    accept: ".doc,.docx,.pdf,.xlsx,.xls,.zip,.png,.jpg,.jpeg",
  },
  plan: {
    inputId: "test-plan-attachment", summaryId: "detail-plan-file-name", buttonId: "upload-test-plan", listId: "plan",
    ariaLabel: "选择附件，可一次选择多个文件", pageLabel: "测试附件", emptyTitle: "还没有测试附件",
    accept: ".doc,.docx,.pdf,.xlsx,.xls,.csv,.xmind,.png,.jpg,.jpeg",
  },
};

export function DetailAttachments({ kind, selectedFiles, items, page, disabled, onFiles, onUpload }: {
  kind: keyof typeof attachmentTypes;
  selectedFiles: File[];
  items: TaskAttachmentSummary[];
  page: number;
  disabled: boolean;
  onFiles: (files: File[]) => void;
  onUpload: () => void;
}) {
  const config = attachmentTypes[kind];
  return <>
    <div className="detail-library-head detail-attachment-head"><h3>附件上传</h3><small>可选，可一次选择多个文件</small></div>
    <div className="detail-upload">
      <FilePicker id={config.inputId} summaryId={config.summaryId} ariaLabel={config.ariaLabel}
        multiple files={selectedFiles} accept={config.accept} disabled={disabled} onChange={onFiles} />
      <button className="detail-button" id={config.buttonId} type="button" disabled={disabled || !selectedFiles.length} onClick={onUpload}>上传</button>
    </div>
    <DetailList kind="files" listId={config.listId} items={items} page={page} emptyTitle={config.emptyTitle} />
  </>;
}

export function DetailAttachmentPager({ kind, count, page, onPage }: {
  kind: keyof typeof attachmentTypes;
  count: number;
  page: number;
  onPage: (page: number) => void;
}) {
  const config = attachmentTypes[kind];
  return <DetailPager kind="files" listId={config.listId} ariaLabel={config.pageLabel} count={count} page={page} onPage={onPage} />;
}
