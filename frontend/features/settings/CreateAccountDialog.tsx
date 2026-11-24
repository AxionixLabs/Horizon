import { useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { TestPersonnel } from "../../../src/release-testing/types.js";
import { accountRoleOptions, type PlatformAccount } from "../../app/account-types.js";
import { requestJson } from "../../shared/api.js";
import { Dialog } from "../../shared/Dialog.js";
import { Select } from "../../shared/Select.js";
import { PersonSelect } from "../../shared/PersonSelect.js";
import "../../app/account-dialog.css";

export function CreateAccountDialog({ personnel, accounts, onCreated, onClose }: { personnel: TestPersonnel[]; accounts: PlatformAccount[]; onCreated: (account: PlatformAccount) => void; onClose: () => void }) {
  const [personId, setPersonId] = useState(""), [username, setUsername] = useState(""), [role, setRole] = useState("member"), [error, setError] = useState("");
  const [created, setCreated] = useState<PlatformAccount & { initialPassword: string }>(), [busy, setBusy] = useState(false), [copied, setCopied] = useState(false);
  const input = useRef<HTMLInputElement>(null), locked = useRef(false);
  const registered = new Set(accounts.map(account => account.personnelUserId).filter(Boolean));
  const eligible = personnel.filter(person => person.enabled && person.userId && !registered.has(person.userId));
  const person = eligible.find(item => item.id === personId);
  const copy = async () => {
    if (!created) return;
    try { await navigator.clipboard.writeText(`账号：${created.username}\n初始密码：${created.initialPassword}`); setCopied(true); setError(""); }
    catch { setError("复制失败，请选中上方账号和密码手动复制"); }
  };
  const submit = async () => {
    if (locked.current) return;
    if (!person) { setError("请选择尚未创建账号的启用人员"); return; }
    if (!username.trim()) { setError("请输入登录账号"); input.current?.focus(); return; }
    locked.current = true; setBusy(true); setError("");
    try {
      const result = await requestJson<PlatformAccount & { initialPassword: string }>("/api/v1/auth/users", { method: "POST", body: JSON.stringify({ personnelId: person.id, username, roles: [role] }) });
      setCreated(result);
      const { initialPassword: _, ...account } = result;
      onCreated(account);
    } catch (error) { setError(error instanceof Error ? error.message : "创建失败，请重试"); }
    finally { locked.current = false; setBusy(false); }
  };
  return createPortal(<Dialog id="create-account-dialog" className="account-dialog" backdropClassName="account-dialog-backdrop" titleId="create-account-title" descriptionId="create-account-description" onClose={() => { if (!locked.current) onClose(); }}>
    <h2 id="create-account-title">{created ? "账号已创建" : "新建账号"}</h2><p id="create-account-description" className="account-dialog-description">{created ? created.displayName : "选择已有人员，为其开通平台账号"}</p>
    {created ? <><div className="account-dialog-fields"><label>登录账号<input readOnly value={created.username} /></label><label>初始密码<input readOnly autoComplete="off" value={created.initialPassword} /></label><p className="account-dialog-hint">初始密码仅在本次创建后显示。请保存并交给本人，登录后可在右上角修改密码。</p></div><p className="account-dialog-error" role="alert">{error}</p><div className="account-dialog-actions"><button type="button" className="btn" onClick={() => void copy()}>{copied ? "已复制" : "复制账号信息"}</button><button type="button" className="btn primary" onClick={onClose}>完成</button></div></> : <form noValidate onSubmit={event => { event.preventDefault(); void submit(); }}>
      <div className="account-dialog-fields"><PersonSelect id="create-account-person" label="选择人员" required value={person?.id ?? ""} disabled={busy} placeholder="搜索并选择人员" emptyMessage="暂无可开通人员，请先在人员配置中添加或启用人员" options={eligible.map(item => ({ value: item.id, label: item.name, description: [item.departmentPath?.join(" / ") || item.department, item.jobNumber ? `工号 ${item.jobNumber}` : item.userId].filter(Boolean).join(" · ") }))} onChange={id => { setPersonId(id); setUsername(eligible.find(item => item.id === id)?.name ?? ""); setError(""); }} /><label>登录账号<input ref={input} required maxLength={80} placeholder="选择人员后自动填入姓名" autoComplete="off" disabled={busy || !person} value={username} onChange={event => setUsername(event.target.value)} /></label><Select id="create-account-role" label="角色" value={role} options={accountRoleOptions} disabled={busy} onChange={setRole} /><p className="account-dialog-hint">仅显示已启用且尚未开通账号的人员。默认使用姓名登录，同名时可添加部门或工号。初始密码由系统自动生成。</p></div>
      <p className="account-dialog-error" role="alert">{error}</p><div className="account-dialog-actions"><button type="button" className="btn" disabled={busy} onClick={onClose}>取消</button><button type="submit" className="btn primary" disabled={busy || !person || !username.trim()} aria-busy={busy}>{busy ? "正在创建" : "创建账号"}</button></div>
    </form>}
  </Dialog>, document.body);
}
