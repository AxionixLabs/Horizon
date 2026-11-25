import { useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { TestPersonnel } from "../../../src/release-testing/types.js";
import { accountUsernameForPerson } from "../../../src/security/account-username.js";
import { accountRoleOptions, type PlatformAccount } from "../../app/account-types.js";
import { requestJson } from "../../shared/api.js";
import { copyText } from "../../shared/clipboard.js";
import { Dialog } from "../../shared/Dialog.js";
import { Select } from "../../shared/Select.js";
import { useBeforeUnload } from "../../shared/useBeforeUnload.js";
import "../../app/account-dialog.css";

export function CreateAccountDialog({ person, accounts, onCreated, onClose }: { person: TestPersonnel; accounts: PlatformAccount[]; onCreated: (account: PlatformAccount) => void; onClose: () => void }) {
  const [role, setRole] = useState("member"), [error, setError] = useState("");
  const [created, setCreated] = useState<PlatformAccount & { initialPassword: string }>(), [busy, setBusy] = useState(false), [copied, setCopied] = useState(false);
  const [copying, setCopying] = useState(false);
  const [saved, setSaved] = useState(false);
  const locked = useRef(false);
  useBeforeUnload(busy || Boolean(created));
  const close = () => { if (!locked.current && !created) onClose(); };
  const username = person ? (() => { try { return accountUsernameForPerson(person, accounts.map(account => account.username)); } catch { return ""; } })() : "";
  const copy = async (button: HTMLButtonElement) => {
    if (!created || copying) return;
    setCopying(true); setCopied(false); setError("");
    try { await copyText(`账号：${created.username}\n初始密码：${created.initialPassword}`, button); setCopied(true); }
    catch { setError("复制失败，请选中上方账号和密码手动复制"); }
    finally { setCopying(false); }
  };
  const finish = () => { if (!locked.current && !copying && saved) onClose(); };
  const submit = async () => {
    if (locked.current) return;
    if (!person) { setError("请选择尚未创建账号的启用人员"); return; }
    locked.current = true; setBusy(true); setError("");
    try {
      const result = await requestJson<PlatformAccount & { initialPassword: string }>("/api/v1/auth/users", { method: "POST", body: JSON.stringify({ personnelId: person.id, roles: [role] }) });
      setCreated(result);
      const { initialPassword: _, ...account } = result;
      onCreated(account);
    } catch (error) { setError(error instanceof Error ? error.message : "创建失败，请重试"); }
    finally { locked.current = false; setBusy(false); }
  };
  return createPortal(<Dialog id="create-account-dialog" className="account-dialog" backdropClassName="account-dialog-backdrop" titleId="create-account-title" descriptionId="create-account-description" onClose={close}>
    <h2 id="create-account-title">{created ? "账号已创建" : "创建账号"}</h2><p id="create-account-description" className="account-dialog-description">{created ? created.displayName : [person.name, person.departmentPath?.join(" / ") || person.department].filter(Boolean).join(" · ")}</p>
    {created ? <><div className="account-dialog-fields"><label>登录账号<input readOnly value={created.username} /></label><label>初始密码<input readOnly autoComplete="off" value={created.initialPassword} /></label><p className="account-dialog-hint">初始密码仅在本次创建后显示，请保存并交给本人。关闭后无法再次查看；如遗失，请由超级管理员重置密码。</p><label className="account-credentials-saved"><input type="checkbox" checked={saved} onChange={event => setSaved(event.target.checked)} />我已保存账号和密码</label></div><p className="account-dialog-error" role="alert">{error}</p><div className="account-dialog-actions"><button type="button" className="btn" aria-disabled={copying} aria-busy={copying} aria-live="polite" onClick={event => void copy(event.currentTarget)}>{copied ? "已复制" : "复制账号信息"}</button><button type="button" className="btn primary" disabled={copying || !saved} onClick={finish}>完成</button></div></> : <form noValidate onSubmit={event => { event.preventDefault(); void submit(); }}>
      <div className="account-dialog-fields"><label>登录账号<input readOnly maxLength={80} autoComplete="off" value={username} placeholder="由人员资料自动生成" /></label><Select id="create-account-role" label="角色" value={role} options={accountRoleOptions} disabled={busy} onChange={setRole} /><p className="account-dialog-hint">人员与账号自动绑定。登录账号由姓名、工号或部门信息生成，不能手动修改；初始密码由系统自动生成。</p></div>
      <p className="account-dialog-error" role="alert">{error}</p><div className="account-dialog-actions"><button type="button" className="btn" disabled={busy} onClick={close}>取消</button><button type="submit" className="btn primary" disabled={busy || !person || !username} aria-busy={busy}>{busy ? "正在创建" : "创建账号"}</button></div>
    </form>}
  </Dialog>, document.body);
}
