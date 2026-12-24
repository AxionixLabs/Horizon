import { useMemo, useRef, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import { ApiError } from "../../shared/api.js";
import { Dialog } from "../../shared/Dialog.js";
import { AssetIcon } from "./AssetIcon.js";
import { CategoryArt } from "./CategoryArt.js";
import { CATEGORY_LABELS } from "./assets-model.js";
import {
  ASSET_CATEGORY_OPTIONS, createAsset, updateAsset,
  type AssetCategory, type AssetDraft, type AssetView,
} from "./phone-loan-api.js";
import { UnsavedDialog } from "./UnsavedDialog.js";
import "./asset-forms.css";

type FieldKey = "brand" | "model" | "imei" | "osVersion";
type FieldValues = Record<FieldKey, string>;

/** 四类资产共用同一套资料字段。 */
const ASSET_FIELDS: readonly { key: FieldKey; label: string; placeholder: string }[] = [
  { key: "brand", label: "品牌", placeholder: "如 Apple、小米" },
  { key: "model", label: "型号", placeholder: "如 iPhone 16 Pro" },
  { key: "osVersion", label: "系统版本", placeholder: "如 iOS 18.2" },
  { key: "imei", label: "IMEI", placeholder: "多个号码用空格或逗号分隔" },
];

const ALL_FIELDS: readonly FieldKey[] = ASSET_FIELDS.map(field => field.key);

function text(value: string): string | undefined {
  return value.trim() || undefined;
}

/** M01 新增资产 / M02 编辑资料：只录设备资料，四类共用字段，全部选填。 */
export function AssetFormDialog({ mode, device, onClose, onSaved, onRecheck }: {
  mode: "create" | "edit";
  device?: AssetView;
  onClose: () => void;
  onSaved: (message: string, saved?: AssetView) => void;
  onRecheck: (cause?: ApiError) => void;
}) {
  const initialCategory = device?.category ?? "phone";
  const initialValues = useMemo<FieldValues>(() => ({
    brand: device?.brand ?? "", model: device?.model ?? "",
    imei: device?.imei ?? "", osVersion: device?.osVersion ?? "",
  }), [device]);
  const [category, setCategory] = useState<AssetCategory>(initialCategory);
  const [values, setValues] = useState<FieldValues>(initialValues);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [imeiError, setImeiError] = useState("");
  const [uncertain, setUncertain] = useState(false);
  const [unsaved, setUnsaved] = useState(false);
  const [conflict, setConflict] = useState("");
  const locked = useRef(false);
  const firstField = useRef<HTMLInputElement>(null);

  const dirty = category !== initialCategory || ALL_FIELDS.some(key => values[key] !== initialValues[key]);

  function attemptClose() {
    if (busy) return;
    if (dirty) { setUnsaved(true); return; }
    onClose();
  }

  function setField(key: FieldKey, value: string) {
    if (key === "imei") setImeiError("");
    setValues(current => ({ ...current, [key]: value }));
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (locked.current || busy || uncertain || conflict || imeiError) return;
    locked.current = true;
    setBusy(true);
    setError("");
    const draft: AssetDraft = {
      category,
      brand: text(values.brand),
      model: text(values.model),
      imei: text(values.imei),
      osVersion: text(values.osVersion),
    };
    try {
      if (mode === "create") {
        await createAsset(draft);
        onSaved("资产已新增，当前为空闲状态");
      } else if (device) {
        const saved = await updateAsset(device.id, draft, device.version);
        onSaved("资产资料已更新", saved);
      }
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 409 && cause.details?.field === "imei") {
        setImeiError(cause.message);
        return;
      }
      if (cause instanceof ApiError && (cause.status === 404 || cause.status === 409)) {
        setConflict(cause.message);
        return;
      }
      if (cause instanceof ApiError && (cause.status === undefined || cause.status >= 500)) setUncertain(true);
      setError(cause instanceof Error ? cause.message : "操作未完成，请重试");
    } finally {
      locked.current = false;
      setBusy(false);
    }
  }

  return <>
    {createPortal(<Dialog id="asset-form" titleId="asset-form-title" className="asset-modal asset-profile-form" backdropClassName="asset-backdrop"
      initialFocus={firstField} onClose={attemptClose}>
      <form className="asset-form" onSubmit={event => void submit(event)}>
        <header className="asset-modal-head">
          {mode === "edit" && <CategoryArt category={category} />}
          <div>
            <h2 id="asset-form-title">{mode === "create" ? "新增资产" : "编辑资料"}</h2>
            {mode === "create"
              ? <p>选定类别后填写设备资料，新增的资产默认为空闲。</p>
              : <p className="asset-profile-meta">{CATEGORY_LABELS[category]}<span className="assets-mono" title="系统资产 ID">{device?.systemAssetId}</span></p>}
          </div>
          <button type="button" className="asset-icon-btn" aria-label="关闭" disabled={busy} onClick={attemptClose}><AssetIcon name="close" /></button>
        </header>
        <div className="asset-modal-body">
          {mode === "create" && <fieldset className="asset-profile-category" disabled={busy}>
            <legend>资产类别<span>创建后不可更改</span></legend>
            <div className="asset-profile-options">
              {ASSET_CATEGORY_OPTIONS.map(({ value, label }) => <label key={value}>
                <input type="radio" name="asset-category" value={value} checked={category === value}
                  onChange={() => setCategory(value)} />
                <CategoryArt category={value} />
                <span>{label}</span>
                {category === value && <AssetIcon name="check" />}
              </label>)}
            </div>
          </fieldset>}
          <div className="asset-profile-fields">
            {ASSET_FIELDS.map((field, index) => <div className={`asset-field${field.key === "imei" ? " full" : ""}`} key={field.key}>
              <label htmlFor={`asset-field-${field.key}`}>{field.label}</label>
              <input id={`asset-field-${field.key}`} ref={index === 0 ? firstField : undefined} maxLength={200}
                value={values[field.key]} placeholder={field.placeholder} disabled={busy}
                aria-invalid={field.key === "imei" && imeiError ? true : undefined}
                aria-describedby={field.key === "imei" && imeiError ? "asset-imei-error" : undefined}
                onChange={event => setField(field.key, event.target.value)} />
              {field.key === "imei" && imeiError && <p id="asset-imei-error" className="asset-field-error" role="alert">{imeiError}</p>}
            </div>)}
          </div>
          {(conflict || error) && <p className="asset-profile-alert" role="alert">{conflict || error}</p>}
        </div>
        <footer className="asset-modal-foot">
          <span className="asset-profile-note">{mode === "create" ? "设备资料均为选填" : "保存后保留当前借用状态"}</span>
          <button type="button" className="btn" disabled={busy} onClick={attemptClose}>取消</button>
          {uncertain
            ? <button type="button" className="btn primary" onClick={() => onRecheck()}>刷新确认结果</button>
            : conflict
              ? <button type="button" className="btn primary" onClick={() => onRecheck()}>刷新台账</button>
              : <button type="submit" className="btn primary" disabled={busy || Boolean(imeiError)} aria-busy={busy}>{busy ? "保存中…" : mode === "create" ? "新增资产" : "保存资料"}</button>}
        </footer>
      </form>
    </Dialog>, document.body)}
    {unsaved && <UnsavedDialog onResume={() => setUnsaved(false)} onDiscard={() => { setUnsaved(false); onClose(); }} />}
  </>;
}
