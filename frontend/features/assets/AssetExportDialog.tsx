import { useMemo, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import { Dialog } from "../../shared/Dialog.js";
import { AssetIcon } from "./AssetIcon.js";
import { ASSET_EXPORT_FIELDS, type AssetExportField } from "./phone-loan-api.js";
import "./asset-forms.css";

const loanStart = ASSET_EXPORT_FIELDS.findIndex(field => field.key === "status");
const columnGroups = [
  { label: "设备资料", fields: ASSET_EXPORT_FIELDS.slice(0, loanStart) },
  { label: "借用信息", fields: ASSET_EXPORT_FIELDS.slice(loanStart) },
];

function SpreadsheetIcon() {
  return <svg className="asset-sheet-icon" viewBox="0 0 42 48" aria-hidden="true">
    <path fill="currentColor" opacity=".12" d="M11 2h17l11 11v28a4 4 0 0 1-4 4H11a4 4 0 0 1-4-4V6a4 4 0 0 1 4-4Z" />
    <g fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round">
      <path d="M11 2h17l11 11v28a4 4 0 0 1-4 4H11a4 4 0 0 1-4-4V6a4 4 0 0 1 4-4ZM28 2v11h11" />
      <path d="M15 11h8m-8 5h8" />
    </g>
    <rect x="1" y="21" width="34" height="18" rx="4" fill="currentColor" />
    <text x="18" y="33.5" textAnchor="middle" fill="var(--panel)" fontSize="11" fontWeight="700">XLSX</text>
  </svg>;
}

export function AssetExportDialog({ onClose, onExport }: {
  onClose: () => void;
  onExport: (fields: readonly AssetExportField[]) => Promise<void>;
}) {
  const [selected, setSelected] = useState(() => new Set(ASSET_EXPORT_FIELDS.map(field => field.key)));
  const [busy, setBusy] = useState(false);
  const allSelected = selected.size === ASSET_EXPORT_FIELDS.length;
  const selectedFields = useMemo(() => ASSET_EXPORT_FIELDS.filter(field => selected.has(field.key)), [selected]);

  function toggle(key: string) {
    setSelected(current => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key); else next.add(key);
      return next;
    });
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || selectedFields.length === 0) return;
    setBusy(true);
    try { await onExport(selectedFields); } finally { setBusy(false); }
  }

  return createPortal(<Dialog id="asset-export" titleId="asset-export-title" className="asset-modal asset-export-modal"
    backdropClassName="asset-backdrop" onClose={busy ? () => undefined : onClose}>
    <form className="asset-form" onSubmit={event => void submit(event)}>
      <header className="asset-modal-head">
        <SpreadsheetIcon />
        <div><h2 id="asset-export-title">导出资产列表</h2><p>导出符合当前筛选条件的全部资产，包含所有分页。</p></div>
        <button type="button" className="asset-icon-btn" aria-label="关闭" disabled={busy} onClick={onClose}><AssetIcon name="close" /></button>
      </header>
      <div className="asset-modal-body">
        <div className="asset-column-summary">
          <label className="asset-column-choice">
            <input type="checkbox" checked={allSelected} disabled={busy}
              ref={input => { if (input) input.indeterminate = !allSelected && selected.size > 0; }}
              onChange={event => setSelected(event.target.checked
                ? new Set(ASSET_EXPORT_FIELDS.map(field => field.key)) : new Set())} />
            全选字段
          </label>
          <span role="status">{selected.size
            ? <>已选 <strong>{selected.size}</strong> / {ASSET_EXPORT_FIELDS.length} 列</>
            : "请至少选一列"}</span>
        </div>
        <div className="asset-column-groups">
          {columnGroups.map(group => <fieldset key={group.label} disabled={busy}>
            <legend>{group.label}</legend>
            {group.fields.map(field => <label className="asset-column-choice" key={field.key}>
              <input type="checkbox" checked={selected.has(field.key)} onChange={() => toggle(field.key)} />
              {field.label}
            </label>)}
          </fieldset>)}
        </div>
      </div>
      <footer className="asset-modal-foot">
        <button type="button" className="btn" disabled={busy} onClick={onClose}>取消</button>
        <button type="submit" className="btn primary" disabled={busy || selectedFields.length === 0} aria-busy={busy}>
          <AssetIcon name="download" />{busy ? "生成中…" : "导出 Excel"}
        </button>
      </footer>
    </form>
  </Dialog>, document.body);
}
