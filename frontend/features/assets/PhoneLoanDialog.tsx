import { useEffect, useRef, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import type { BorrowPhoneInput, CreatePhoneInput, PhoneDeviceDetails, PhoneLoanDetails, UpdatePhoneInput } from "../../../src/phone-loans/types.js";
import type { TestPersonnel } from "../../../src/release-testing/types.js";
import { ApiError, requestJson } from "../../shared/api.js";
import { Dialog } from "../../shared/Dialog.js";
import { Icon } from "../../shared/Icon.js";
import { PersonSelect } from "../../shared/PersonSelect.js";
import { taskPersonnelOptions } from "../testing/task-personnel.js";
import { PHONE_LOANS_PATH, type PhoneDeviceView } from "./phone-loan-api.js";

export type PhoneLoanAction = { type: "create" } | { type: "edit" | "borrow" | "return"; device: PhoneDeviceView };
type LoanMode = "external" | "internal";
type LoanDraft = { mode: LoanMode; user: string; borrower: string; dueDate: string; note: string };

const actionTitle = { create: "新增手机", edit: "编辑手机资料", borrow: "登记借出", return: "登记归还" };

function readText(values: FormData, key: string) {
  const value = values.get(key);
  return typeof value === "string" ? value.trim() || undefined : undefined;
}

function readDevice(values: FormData): PhoneDeviceDetails {
  const brand = readText(values, "brand");
  const model = readText(values, "model");
  const frequency = readText(values, "reminderFrequency");
  const reminderFrequency = frequency === undefined ? undefined : Number(frequency);
  if (!brand || !model) throw new Error("请填写品牌和型号");
  if (reminderFrequency !== undefined && (!Number.isSafeInteger(reminderFrequency) || reminderFrequency < 0)) throw new Error("超期通知频率须为非负整数");
  return { brand, model, imei: readText(values, "imei"), purpose: readText(values, "purpose"), osVersion: readText(values, "osVersion"), reminderFrequency };
}

function prepareLoan(draft: LoanDraft, personnel: TestPersonnel[]): PhoneLoanDetails {
  const userId = personnel.find(person => person.enabled && person.id === draft.user)?.userId;
  const borrowerId = personnel.find(person => person.enabled && person.id === draft.borrower)?.userId;
  const note = draft.note.trim() || undefined;
  if (draft.user && !userId) throw new Error("请重新选择有效的使用人");
  if (draft.mode === "internal") {
    if (!userId) throw new Error("请选择组内协调的使用人");
    return { userId, note };
  }
  if (!borrowerId || !draft.dueDate) throw new Error("请选择有效的借用人并填写预计归还日期");
  return { userId, borrowerId, dueDate: draft.dueDate, note };
}

function LoanFields({ draft, onChange, personnel, busy }: {
  draft: LoanDraft;
  onChange: (draft: LoanDraft) => void;
  personnel?: TestPersonnel[];
  busy: boolean;
}) {
  const people = taskPersonnelOptions(personnel ?? [], [draft.user, draft.borrower]);
  const external = draft.mode === "external";
  return <div className="phone-loan-fields">
    <fieldset className="phone-loan-mode">
      <legend>借用方式</legend>
      <label><input type="radio" name="loanMode" checked={external} disabled={busy} onChange={() => onChange({ ...draft, mode: "external" })} />外借</label>
      <label><input type="radio" name="loanMode" checked={!external} disabled={busy} onChange={() => onChange({ ...draft, mode: "internal" })} />组内协调</label>
    </fieldset>
    {!personnel && <p className="phone-loan-help" role="status">正在等待人员目录…</p>}
    <div className="phone-loan-grid">
      <PersonSelect id="phone-loan-user" label="使用人" options={people} value={draft.user} required={!external} disabled={busy || !personnel}
        emptyMessage="人员目录暂无可选人员" onChange={user => onChange({ ...draft, user })} />
      {external && <>
        <PersonSelect id="phone-loan-borrower" label="借用人" options={people} value={draft.borrower} required disabled={busy || !personnel}
          emptyMessage="人员目录暂无可选人员" onChange={borrower => onChange({ ...draft, borrower })} />
        <label>预计归还日期<input type="date" value={draft.dueDate} required disabled={busy} onChange={event => onChange({ ...draft, dueDate: event.target.value })} /></label>
      </>}
      <label className="phone-loan-wide">备注<textarea value={draft.note} rows={2} maxLength={1000} disabled={busy} onChange={event => onChange({ ...draft, note: event.target.value })} /></label>
    </div>
  </div>;
}

export function PhoneLoanDialog({ action, personnel, onClose, onSaved, onRecheck }: {
  action: PhoneLoanAction;
  personnel?: TestPersonnel[];
  onClose: () => void;
  onSaved: (device: PhoneDeviceView) => void;
  onRecheck: (cause?: ApiError) => void;
}) {
  const [initialLoan, setInitialLoan] = useState(false);
  const [draft, setDraft] = useState<LoanDraft>({ mode: "external", user: "", borrower: "", dueDate: "", note: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [resultUncertain, setResultUncertain] = useState(false);
  const locked = useRef(false);
  const active = useRef(true);
  const brand = useRef<HTMLInputElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const showDeviceFields = action.type === "create" || action.type === "edit";
  const editing = action.type === "edit" ? action.device : undefined;
  const withLoan = action.type === "borrow" || action.type === "create" && initialLoan;

  useEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);

  function close() {
    if (locked.current) return;
    if (resultUncertain) onRecheck();
    else onClose();
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (locked.current || resultUncertain) return;
    const values = new FormData(event.currentTarget);
    locked.current = true;
    setBusy(true);
    setError("");
    try {
      const loan = withLoan ? prepareLoan(draft, personnel ?? []) : undefined;
      let url = PHONE_LOANS_PATH;
      let payload: CreatePhoneInput | BorrowPhoneInput | UpdatePhoneInput;
      let method = "POST";
      if (action.type === "create") {
        payload = { ...readDevice(values), initialLoan: loan };
      } else if (action.type === "edit") {
        method = "PATCH";
        url = `${PHONE_LOANS_PATH}/${encodeURIComponent(action.device.id)}`;
        payload = { ...readDevice(values), version: action.device.version };
      } else {
        url = `${PHONE_LOANS_PATH}/${encodeURIComponent(action.device.id)}/${action.type}`;
        payload = { version: action.device.version, ...loan };
      }
      const device = await requestJson<PhoneDeviceView>(url, { method, body: JSON.stringify(payload) });
      if (active.current) onSaved(device);
    } catch (cause) {
      if (!active.current) return;
      if (cause instanceof ApiError && (cause.status === 404 || cause.status === 409)) {
        onRecheck(cause);
        return;
      }
      if (cause instanceof ApiError && (cause.status === undefined || cause.status >= 500)) setResultUncertain(true);
      setError(cause instanceof Error ? cause.message : "操作未完成，请重试");
    } finally {
      locked.current = false;
      if (active.current) setBusy(false);
    }
  }

  return createPortal(<Dialog id="phone-loan-modal" titleId="phone-loan-title" className="phone-loan-dialog" backdropClassName="phone-loan-backdrop"
    initialFocus={showDeviceFields ? brand : action.type === "return" ? cancel : undefined} onClose={close}>
    <header className="phone-loan-dialog-header">
      <div><h2 id="phone-loan-title">{actionTitle[action.type]}</h2>{(action.type === "borrow" || action.type === "return") && <>
        <p>{action.device.brand} {action.device.model}</p>
        {action.device.imei && <p className="phone-loan-imei">IMEI {action.device.imei}</p>}
      </>}</div>
      <button type="button" className="phone-loan-close" aria-label="关闭" disabled={busy} onClick={close}><Icon name="close" /></button>
    </header>
    <form className="phone-loan-form" onSubmit={event => void submit(event)}>
      {showDeviceFields && <div className="phone-loan-grid">
        <label>品牌<input ref={brand} name="brand" defaultValue={editing?.brand} required maxLength={200} disabled={busy} /></label>
        <label>型号<input name="model" defaultValue={editing?.model} required maxLength={200} disabled={busy} /></label>
        <label>IMEI<input name="imei" defaultValue={editing?.imei} maxLength={200} disabled={busy} /></label>
        <label>系统版本<input name="osVersion" defaultValue={editing?.osVersion} maxLength={200} disabled={busy} /></label>
        <label>内测用途<input name="purpose" defaultValue={editing?.purpose} maxLength={200} disabled={busy} /></label>
        <label>超期通知频率（天）<input type="number" name="reminderFrequency" defaultValue={editing?.reminderFrequency} min="0" step="1" placeholder="留空或填 0 可关闭" disabled={busy} /></label>
      </div>}
      {action.type === "create" && <>
        <label className="phone-loan-initial"><input type="checkbox" checked={initialLoan} disabled={busy} onChange={event => setInitialLoan(event.target.checked)} />录入当前借用</label>
        {initialLoan && <p className="phone-loan-help">仅录入现有借用状态，历史借出通知不会补发。</p>}
      </>}
      {withLoan && <LoanFields draft={draft} onChange={setDraft} personnel={personnel} busy={busy} />}
      {action.type === "return" && <p className="phone-loan-help">登记后，设备恢复空闲，使用人、借用人、预计归还日期和备注将清空。</p>}
      {error && <p className="assets-error phone-loan-help" role="alert">{error}</p>}
      <footer className="phone-loan-actions">
        <button className="btn" type="button" ref={cancel} disabled={busy} onClick={close}>取消</button>
        {resultUncertain ? <button className="btn primary" type="button" onClick={() => onRecheck()}>刷新确认结果</button> :
          <button className="btn primary" type="submit" disabled={busy || withLoan && !personnel} aria-busy={busy}>{busy ? "保存中…" : action.type === "edit" ? "保存资料" : actionTitle[action.type]}</button>}
      </footer>
    </form>
  </Dialog>, document.body);
}
