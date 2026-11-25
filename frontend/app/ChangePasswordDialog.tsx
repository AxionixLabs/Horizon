import { useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Dialog } from "../shared/Dialog.js";
import { useFeedback } from "../shared/FeedbackProvider.js";
import { useAuth } from "./auth.js";
import "./account-dialog.css";

export function ChangePasswordDialog({ onClose, required = false }: { onClose: () => void; required?: boolean }) {
  const { user, changePassword, logout } = useAuth();
  const { notify } = useFeedback();
  const [currentPassword, setCurrentPassword] = useState(""), [newPassword, setNewPassword] = useState(""), [confirmation, setConfirmation] = useState("");
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  const input = useRef<HTMLInputElement>(null), locked = useRef(false);
  const leave = async () => {
    if (locked.current) return;
    if (!required) { onClose(); return; }
    locked.current = true; setBusy(true);
    try { await logout(); }
    catch { setError("退出失败，请重试。"); }
    finally { locked.current = false; setBusy(false); }
  };
  const submit = async () => {
    if (locked.current) return;
    if (newPassword !== confirmation) { setError("两次输入的新密码不一致"); return; }
    if (newPassword === currentPassword) { setError("新密码不能与当前密码相同"); return; }
    locked.current = true; setBusy(true); setError("");
    try { await changePassword(currentPassword, newPassword); notify("密码已修改，请使用新密码重新登录。"); }
    catch (error) { setError(error instanceof Error ? error.message : "修改失败，请重试"); }
    finally { locked.current = false; setBusy(false); }
  };
  return createPortal(<Dialog id="change-password-dialog" className="account-dialog" backdropClassName="account-dialog-backdrop" titleId="change-password-title" descriptionId="change-password-description" initialFocus={input} onClose={() => { if (!locked.current && !required) onClose(); }}>
    <h2 id="change-password-title">{required ? "设置新密码" : "修改密码"}</h2><p id="change-password-description" className="account-dialog-description">{required ? `当前账号：${user?.username}。密码已重置，请设置自己的密码后继续。` : `当前账号：${user?.username}。修改后所有设备需要重新登录。`}</p>
    <form onSubmit={event => { event.preventDefault(); void submit(); }}>
      <input type="hidden" name="username" autoComplete="username" value={user?.username ?? ""} />
      <div className="account-dialog-fields">
        <label>{required ? "临时密码" : "当前密码"}<input ref={input} type="password" autoComplete="current-password" required maxLength={512} disabled={busy} value={currentPassword} onChange={event => setCurrentPassword(event.target.value)} /></label>
        <label>新密码<input type="password" autoComplete="new-password" required minLength={12} maxLength={512} disabled={busy} value={newPassword} onChange={event => setNewPassword(event.target.value)} /></label>
        <label>确认新密码<input type="password" autoComplete="new-password" required minLength={12} maxLength={512} disabled={busy} value={confirmation} onChange={event => setConfirmation(event.target.value)} /></label>
        <p className="account-dialog-hint">使用 12 至 512 个字符，不能与当前密码相同。</p>
      </div>
      <p className="account-dialog-error" role="alert">{error}</p>
      <div className="account-dialog-actions"><button type="button" className="btn" disabled={busy} onClick={() => void leave()}>{required ? "退出登录" : "取消"}</button><button type="submit" className="btn primary" disabled={busy}>{busy ? "正在保存" : "保存新密码"}</button></div>
    </form>
  </Dialog>, document.body);
}
