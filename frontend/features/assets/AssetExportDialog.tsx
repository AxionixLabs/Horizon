import { useMemo, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import { Dialog } from "../../shared/Dialog.js";
import { ASSET_EXPORT_FIELDS, type AssetExportField } from "./phone-loan-api.js";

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
        <div><h2 id="asset-export-title">导出资产列表</h2><p>导出当前查询条件下的全部资产，可选择表格字段。</p></div>
      </header>
      <div className="asset-modal-body">
        <div className="asset-export-select-all">
          <label><input type="checkbox" checked={allSelected} onChange={event => setSelected(event.target.checked
            ? new Set(ASSET_EXPORT_FIELDS.map(field => field.key)) : new Set())} /> 全选字段</label>
          <span>{selectedFields.length} / {ASSET_EXPORT_FIELDS.length}</span>
        </div>
        <div className="asset-export-fields">
          {ASSET_EXPORT_FIELDS.map(field => <label key={field.key}>
            <input type="checkbox" checked={selected.has(field.key)} onChange={() => toggle(field.key)} />
            {field.label}
          </label>)}
        </div>
      </div>
      <footer className="asset-modal-foot">
        <button type="button" className="btn" disabled={busy} onClick={onClose}>取消</button>
        <button type="submit" className="btn primary" disabled={busy || selectedFields.length === 0}>{busy ? "生成中…" : "导出 Excel"}</button>
      </footer>
    </form>
  </Dialog>, document.body);
}
