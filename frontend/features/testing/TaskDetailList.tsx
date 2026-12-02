import type { CSSProperties } from "react";
import type { TaskAttachmentSummary } from "../../../src/release-testing/types.js";
import { dateLabel, pageSizes, type DetailRecord } from "./task-detail-model.js";
import { TaskEvidenceTimeline } from "./TaskEvidenceTimeline.js";

function DetailIcon() {
  return <svg className="detail-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 2v6h6M8 13h8M8 17h5" /></svg>;
}

export function DetailList({ kind, listId = kind, items, page, emptyTitle }: { kind: "files" | "records"; listId?: string; items: Array<TaskAttachmentSummary | DetailRecord>; page: number; emptyTitle: string }) {
  const size = pageSizes[kind];
  const total = Math.max(1, Math.ceil(items.length / size));
  const currentPage = Math.min(Math.max(0, page), total - 1);
  const rows = items.slice(currentPage * size, currentPage * size + size);
  if (kind === "records") return <TaskEvidenceTimeline key={currentPage} items={rows as DetailRecord[]} id={`detail-${listId}`} emptyTitle={emptyTitle} />;
  return <div className="detail-records" data-list-kind={kind} id={`detail-${listId}`} style={{ "--detail-list-rows": size } as CSSProperties}>
      {rows.length ? rows.map(value => {
        const file = value as TaskAttachmentSummary;
        return <div className="detail-record detail-file" key={file.id}>
          <DetailIcon />
          <div><a href={`/api/v1/management/task-attachments/${encodeURIComponent(file.id)}`} title={file.fileName}>{file.fileName}</a><small>{Math.ceil(file.size / 1024)} KB · {dateLabel(file.createdAt)}</small></div>
          {file.uploadedBy && <span className="detail-file-uploader" title={file.uploadedBy.name} aria-label={`上传人：${file.uploadedBy.name}`}>{file.uploadedBy.name}</span>}
        </div>;
      }) : <div className="detail-empty"><strong>{emptyTitle}</strong><span>附件可选，阶段推进不受影响</span></div>}
  </div>;
}

export function DetailPager({ kind, listId = kind, count, page, onPage, ariaLabel }: {
  kind: "files" | "records";
  listId?: string;
  count: number;
  page: number;
  onPage: (page: number) => void;
  ariaLabel?: string;
}) {
  const total = Math.max(1, Math.ceil(count / pageSizes[kind]));
  const currentPage = Math.min(Math.max(0, page), total - 1);
  const label = ariaLabel ?? (kind === "files" ? "提测内容" : "记录");
  return <div className="detail-pager">
    <button type="button" data-detail-list={listId} data-detail-page="-1" aria-label={`上一页${label}`}
      disabled={currentPage === 0} onClick={() => onPage(Math.max(0, currentPage - 1))}>‹</button>
    <span>{currentPage + 1} / {total} 页 · 共 {count} 条</span>
    <button type="button" data-detail-list={listId} data-detail-page="1" aria-label={`下一页${label}`}
      disabled={currentPage >= total - 1} onClick={() => onPage(Math.min(total - 1, currentPage + 1))}>›</button>
  </div>;
}

