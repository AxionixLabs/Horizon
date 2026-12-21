import { useMemo, useRef, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import { ApiError } from "../../shared/api.js";
import { Dialog } from "../../shared/Dialog.js";
import { Icon } from "../../shared/Icon.js";
import { Select } from "../../shared/Select.js";
import { CATEGORY_LABELS } from "./assets-model.js";
import {
  ASSET_CATEGORY_OPTIONS, createAsset, updateAsset,
  type AssetCategory, type AssetDraft, type AssetView,
} from "./phone-loan-api.js";
import { UnsavedDialog } from "./UnsavedDialog.js";

type FieldKey = "brand" | "model" | "name" | "imei" | "osVersion" | "internalUse";
type FieldValues = Record<FieldKey, string>;

interface FieldDef { key: FieldKey; label: string; placeholder: string; wide?: boolean }

const PLACEHOLDERS: Record<FieldKey, string> = {
  brand: "如 Apple、小米",
  model: "如 iPhone 15",
  name: "如 转接器 A",
  imei: "人工填写，不校验不查重",
  osVersion: "如 iOS 18.2",
  internalUse: "选填，说明本轮内测用途",
};

const CATEGORY_FIELDS: Record<AssetCategory, readonly FieldDef[]> = {
  phone: [
    { key: "brand", label: "品牌", placeholder: PLACEHOLDERS.brand },
    { key: "model", label: "型号", placeholder: PLACEHOLDERS.model },
    { key: "imei", label: "IMEI", placeholder: PLACEHOLDERS.imei },
    { key: "osVersion", label: "系统版本", placeholder: PLACEHOLDERS.osVersion },
    { key: "internalUse", label: "内测用途", placeholder: PLACEHOLDERS.internalUse, wide: true },
  ],
  tablet: [
    { key: "brand", label: "品牌", placeholder: PLACEHOLDERS.brand },
    { key: "model", label: "型号", placeholder: PLACEHOLDERS.model },
    { key: "imei", label: "IMEI", placeholder: PLACEHOLDERS.imei },
    { key: "osVersion", label: "系统版本", placeholder: PLACEHOLDERS.osVersion },
  ],
  laptop: [
    { key: "brand", label: "品牌", placeholder: PLACEHOLDERS.brand },
    { key: "model", label: "型号", placeholder: PLACEHOLDERS.model },
    { key: "imei", label: "IMEI", placeholder: PLACEHOLDERS.imei },
    { key: "osVersion", label: "系统版本", placeholder: PLACEHOLDERS.osVersion },
  ],
  accessory: [
    { key: "name", label: "配件名称", placeholder: PLACEHOLDERS.name },
    { key: "brand", label: "品牌", placeholder: PLACEHOLDERS.brand },
  ],
};

const ALL_FIELDS: readonly FieldKey[] = ["brand", "model", "name", "imei", "osVersion", "internalUse"];

function text(value: string): string | undefined {
  return value.trim() || undefined;
}

/** M01 新增资产 / M02 编辑资料：只录设备资料，全部选填，类别决定字段。 */
export function AssetFormDialog({ mode, device, onClose, onSaved, onRecheck }: {
  mode: "create" | "edit";
  device?: AssetView;
  onClose: () => void;
  onSaved: (message: string) => void;
  onRecheck: (cause?: ApiError) => void;
}) {
  const initialCategory = device?.category ?? "phone";
  const initialValues = useMemo<FieldValues>(() => ({
    brand: device?.brand ?? "", model: device?.model ?? "", name: device?.name ?? "",
    imei: device?.imei ?? "", osVersion: device?.osVersion ?? "", internalUse: device?.internalUse ?? "",
  }), [device]);
  const [category, setCategory] = useState<AssetCategory>(initialCategory);
  const [values, setValues] = useState<FieldValues>(initialValues);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [uncertain, setUncertain] = useState(false);
  const [unsaved, setUnsaved] = useState(false);
  const [conflict, setConflict] = useState("");
  const locked = useRef(false);
  const firstField = useRef<HTMLInputElement>(null);

  const fields = CATEGORY_FIELDS[category];
  const dirty = category !== initialCategory || ALL_FIELDS.some(key => values[key] !== initialValues[key]);

  function attemptClose() {
    if (busy) return;
    if (dirty) { setUnsaved(true); return; }
    onClose();
  }

  function setField(key: FieldKey, value: string) {
    setValues(current => ({ ...current, [key]: value }));
  }

  function changeCategory(value: AssetCategory) {
    const available = new Set(CATEGORY_FIELDS[value].map(field => field.key));
    setCategory(value);
    setValues(current => Object.fromEntries(ALL_FIELDS.map(key => [key, available.has(key) ? current[key] : ""])) as FieldValues);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (locked.current || busy || uncertain || conflict) return;
    locked.current = true;
    setBusy(true);
    setError("");
    const allowed = new Set(fields.map(field => field.key));
    const draft: AssetDraft = {
      category,
      brand: allowed.has("brand") ? text(values.brand) : undefined,
      model: allowed.has("model") ? text(values.model) : undefined,
      name: allowed.has("name") ? text(values.name) : undefined,
      imei: allowed.has("imei") ? text(values.imei) : undefined,
      osVersion: allowed.has("osVersion") ? text(values.osVersion) : undefined,
      internalUse: allowed.has("internalUse") ? text(values.internalUse) : undefined,
    };
    try {
      if (mode === "create") {
        await createAsset(draft);
        onSaved("资产已新增，当前为空闲状态");
      } else if (device) {
        await updateAsset(device.id, draft, device.version);
        onSaved("资产资料已更新");
      }
    } catch (cause) {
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
    {createPortal(<Dialog id="asset-form" titleId="asset-form-title" className="asset-modal" backdropClassName="asset-backdrop"
      initialFocus={firstField} onClose={attemptClose}>
      <form className="asset-form" onSubmit={event => void submit(event)}>
        <header className="asset-modal-head">
          <div>
            <h2 id="asset-form-title">{mode === "create" ? "新增资产" : "编辑资料"}</h2>
            <p>{mode === "create"
              ? "只录入设备资料，保存后为「空闲」，不产生借还通知。"
              : "保存后保留当前借用关系，不影响借用状态。"}</p>
          </div>
          <button type="button" className="asset-icon-btn" aria-label="关闭" disabled={busy} onClick={attemptClose}><Icon name="close" /></button>
        </header>
        <div className="asset-modal-body">
          {mode === "create"
            ? <div className="asset-field" style={{ marginBottom: 16 }}>
              <Select id="asset-category" label="资产类别" value={category} disabled={busy}
                options={ASSET_CATEGORY_OPTIONS.map(option => ({
                  value: option.value,
                  label: option.label,
                }))}
                onChange={value => changeCategory(value as AssetCategory)} />
              <p className="asset-hint">不同类别展示对应字段，未填写内容会保持为空。</p>
            </div>
            : <div className="asset-form-grid" style={{ marginBottom: 16 }}>
              <div className="asset-field">
                <label>资产类别</label>
                <div className="asset-readonly">{CATEGORY_LABELS[category]}</div>
                <p className="asset-hint">类别创建后不可修改</p>
              </div>
              <div className="asset-field">
                <label>系统资产 ID</label>
                <div className="asset-readonly"><span className="assets-mono">{device?.systemAssetId}</span></div>
              </div>
            </div>}
          <div className="asset-form-grid">
            {fields.map((field, index) => <div className={`asset-field${field.wide ? " full" : ""}`} key={field.key}>
              <label htmlFor={`asset-field-${field.key}`}>{field.label}</label>
              <input id={`asset-field-${field.key}`} ref={index === 0 ? firstField : undefined} maxLength={200}
                value={values[field.key]} placeholder={field.placeholder} disabled={busy}
                onChange={event => setField(field.key, event.target.value)} />
            </div>)}
          </div>
          {conflict && <p className="assets-status" role="alert" style={{ padding: "12px 0 0" }}>{conflict}</p>}
          {error && <p className="assets-status" role="alert" style={{ padding: "12px 0 0" }}>{error}</p>}
        </div>
        <footer className="asset-modal-foot">
          <button type="button" className="btn" disabled={busy} onClick={attemptClose}>取消</button>
          {uncertain
            ? <button type="button" className="btn primary" onClick={() => onRecheck()}>刷新确认结果</button>
            : conflict
              ? <button type="button" className="btn primary" onClick={() => onRecheck()}>刷新台账</button>
              : <button type="submit" className="btn primary" disabled={busy} aria-busy={busy}>{busy ? "保存中…" : mode === "create" ? "新增资产" : "保存资料"}</button>}
        </footer>
      </form>
    </Dialog>, document.body)}
    {unsaved && <UnsavedDialog onResume={() => setUnsaved(false)} onDiscard={() => { setUnsaved(false); onClose(); }} />}
  </>;
}
