import { useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { TestPersonnel } from "../../../src/release-testing/types.js";
import { accountRoleOptions, type PlatformAccount } from "../../app/account-types.js";
import { requestJson } from "../../shared/api.js";
import { Dialog } from "../../shared/Dialog.js";
import { Select } from "../../shared/Select.js";
import "../../app/account-dialog.css";

export function CreateAccountDialog({ person, onCreated, onClose }: { person: TestPersonnel; onCreated: (account: PlatformAccount) => void; onClose: () => void }) {
  const [username, setUsername] = useState(person.name), [role, setRole] = useState("member"), [error, setError] = useState("");
  const [created, setCreated] = useState<PlatformAccount & { initialPassword: string }>(), [busy, setBusy] = useState(false), [copied, setCopied] = useState(false);
  const input = useRef<HTMLInputElement>(null), locked = useRef(false);
  const copy = async () => {
    if (!created) return;
    try { await navigator.clipboard.writeText(`账号：${created.username}\n初始密码：${created.initialPassword}`); setCopied(true); setError(""); }
    catch { setError("复制失败，请选中上方账号和密码手动复制"); }
  };
  const submit = async () => {
    if (locked.current) return;
    locked.current = true; setBusy(true); setError("");
    try {
      const result = await requestJson<PlatformAccount & { initialPassword: string }>("/api/v1/auth/users", { method: "POST", body: JSON.stringify({ personnelId: person.id, username, roles: [role] }) });
      setCreated(result);
      const { initialPassword: _, ...account } = result;
      onCreated(account);
    } catch (error) { setError(error instanceof Error ? error.message : "创建失败，请重试"); }
    finally { locked.current = false; setBusy(false); }
  };
  return createPortal(<Dialog id="create-account-dialog" className="account-dialog" backdropClassName="account-dialog-backdrop" titleId="create-account-title" descriptionId="create-account-description" initialFocus={input} onClose={() => { if (!locked.current) onClose(); }}>
    <h2 id="create-account-title">{created ? "账号已创建" : "创建账号"}</h2><p id="create-account-description" className="account-dialog-description">{person.name}{person.department ? ` · ${person.department}` : ""}</p>
    {created ? <><div className="account-dialog-fields"><label>登录账号<input readOnly value={created.username} /></label><label>初始密码<input readOnly autoComplete="off" value={created.initialPassword} /></label><p className="account-dialog-hint">初始密码仅在本次创建后显示。请保存并交给本人，登录后可在右上角修改密码。</p></div><p className="account-dialog-error" role="alert">{error}</p><div className="account-dialog-actions"><button type="button" className="btn" onClick={() => void copy()}>{copied ? "已复制" : "复制账号信息"}</button><button type="button" className="btn primary" onClick={onClose}>完成</button></div></> : <form onSubmit={event => { event.preventDefault(); void submit(); }}>
      <div className="account-dialog-fields"><label>登录账号<input ref={input} required maxLength={80} autoComplete="off" disabled={busy} value={username} onChange={event => setUsername(event.target.value)} /></label><Select id="create-account-role" label="角色" value={role} options={accountRoleOptions} disabled={busy} onChange={setRole} /><p className="account-dialog-hint">默认使用姓名登录；同名时可添加部门或工号。初始密码由系统自动生成。</p></div>
      <p className="account-dialog-error" role="alert">{error}</p><div className="account-dialog-actions"><button type="button" className="btn" disabled={busy} onClick={onClose}>取消</button><button type="submit" className="btn primary" disabled={busy || !username.trim()}>{busy ? "正在创建" : "创建账号"}</button></div>
    </form>}
  </Dialog>, document.body);
}
