import { useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { PlatformAccount } from "../../app/account-types.js";
import { ApiError, requestJson } from "../../shared/api.js";
import { copyText } from "../../shared/clipboard.js";
import { Dialog } from "../../shared/Dialog.js";
import { useBeforeUnload } from "../../shared/useBeforeUnload.js";
import "../../app/account-dialog.css";

const operationId = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, "0")).join("");
type ResetStatus = { applied: boolean; account: PlatformAccount };

export function ResetPasswordDialog({ account, department, onUpdated, onClose }: {
  account: PlatformAccount; department?: string; onUpdated: (account: PlatformAccount) => void; onClose: () => void;
}) {
  const [current, setCurrent] = useState(account);
  const [phase, setPhase] = useState<"confirm" | "success" | "unknown" | "received" | "conflict">("confirm");
  const [password, setPassword] = useState(""), [error, setError] = useState("");
  const [busy, setBusy] = useState(false), [copied, setCopied] = useState(false), [copying, setCopying] = useState(false);
  const [saved, setSaved] = useState(false);
  const id = useRef("");
  const locked = useRef(false), cancel = useRef<HTMLButtonElement>(null);
  useBeforeUnload(busy || phase === "success");
  const close = () => { if (!locked.current && phase !== "success") onClose(); };
  const finish = () => { if (!locked.current && !copying && saved) onClose(); };
  const path = `/api/v1/auth/users/${encodeURIComponent(account.id)}/password-reset`;
  const update = (value: PlatformAccount) => { setCurrent(value); onUpdated(value); };
  const reconcile = async () => {
    const status = await requestJson<ResetStatus>(`${path}/${id.current}`);
    update(status.account);
    if (status.applied) {
      setPhase("received");
      setError("重置已生效，但未收到新密码。如需再次重置，请重新确认。");
    } else if (status.account.passwordVersion !== current.passwordVersion) {
      setPhase("conflict"); setError("该账号密码已发生变化，请重新确认后操作。");
    } else {
      setPhase("confirm"); setError("尚未确认重置生效，可重试同一次操作。");
    }
  };
  const submit = async () => {
    if (locked.current || phase !== "confirm") return;
    locked.current = true; setBusy(true); setError("");
    try {
      id.current ||= operationId();
      const result = await requestJson<{ account: PlatformAccount; temporaryPassword: string }>(path, {
        method: "POST", body: JSON.stringify({ operationId: id.current, expectedVersion: current.passwordVersion }),
      });
      update(result.account); setPassword(result.temporaryPassword); setPhase("success");
    } catch (cause) {
      if (cause instanceof ApiError && cause.status && cause.status < 500 && cause.status !== 409) {
        setError(cause.message);
      } else {
        setPhase("unknown");
        try { await reconcile(); }
        catch { setError("暂时无法确认重置结果，请恢复连接后核对。不会自动再次重置。"); }
      }
    } finally { locked.current = false; setBusy(false); }
  };
  const check = async () => {
    if (locked.current) return;
    locked.current = true; setBusy(true);
    try { await reconcile(); }
    catch { setError("暂时无法确认重置结果，请稍后再次核对。"); }
    finally { locked.current = false; setBusy(false); }
  };
  const copy = async (button: HTMLButtonElement) => {
    if (copying) return;
    setCopying(true); setCopied(false); setError("");
    try { await copyText(`账号：${current.username}\n新密码：${password}`, button); setCopied(true); }
    catch { setError("复制失败，请选中上方账号和密码手动复制"); }
    finally { setCopying(false); }
  };
  const confirmAgain = () => { id.current = ""; setPhase("confirm"); setError(""); };
  return createPortal(<Dialog id="reset-password-dialog" className="account-dialog reset-password-dialog" backdropClassName="account-dialog-backdrop" titleId="reset-password-title" descriptionId="reset-password-description" initialFocus={cancel} onClose={close}>
    <h2 id="reset-password-title">{phase === "success" || phase === "received" ? "密码已重置" : "重置密码"}</h2>
    <p id="reset-password-description" className="account-dialog-description">{[current.displayName, department].filter(Boolean).join(" · ")}</p>
    <div className="account-dialog-fields">
      <label>登录账号<input readOnly value={current.username} /></label>
      {phase === "success" && <label>新密码<input readOnly autoComplete="off" value={password} /></label>}
      <p className="account-dialog-hint">{phase === "success" ? "新密码仅本次显示，请保存并交给本人。登录后须先设置自己的密码。" : "重置后，原密码失效，该账号所有设备需重新登录。"}{!current.active && "该账号仍保持停用。"}</p>
      {phase === "success" && <label className="account-credentials-saved"><input type="checkbox" checked={saved} onChange={event => setSaved(event.target.checked)} />我已保存账号和密码</label>}
    </div>
    <p className="account-dialog-error" role="alert">{error}</p>
    <div className="account-dialog-actions">
      {phase === "success" ? <><button type="button" className="btn" aria-disabled={copying} aria-busy={copying} aria-live="polite" onClick={event => void copy(event.currentTarget)}>{copied ? "已复制" : "复制账号信息"}</button><button type="button" className="btn primary" disabled={copying || !saved} onClick={finish}>完成</button></>
        : <><button ref={cancel} type="button" className="btn" disabled={busy} onClick={close}>{phase === "confirm" ? "取消" : "关闭"}</button>
          <button type="button" className="btn primary" disabled={busy} aria-busy={busy} onClick={() => phase === "confirm" ? void submit() : phase === "unknown" ? void check() : confirmAgain()}>{busy ? "处理中…" : phase === "confirm" ? "确认重置" : phase === "unknown" ? "核对结果" : "重新确认"}</button></>}
    </div>
  </Dialog>, document.body);
}
