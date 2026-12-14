import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useAuth } from "../../app/auth.js";
import { accountRoleOptions, type PlatformAccount } from "../../app/account-types.js";
import { ApiError, requestJson } from "../../shared/api.js";
import { notifyAuthChanged } from "../../shared/auth-events.js";
import { Dialog } from "../../shared/Dialog.js";
import { useFeedback } from "../../shared/FeedbackProvider.js";
import { Select } from "../../shared/Select.js";
import { Icon } from "../../shared/Icon.js";
import { CloseButton } from "./PlatformDialog.js";
import { accountRole, type PersonnelEntry } from "./personnel-directory-model.js";

export function PersonnelDrawer({ entry, accountsReady, busy, onClose, onCreate, onReset, onUpdated, onRefresh, onRemove }: {
  entry: PersonnelEntry; accountsReady: boolean; busy: boolean; onClose: () => void;
  onCreate: () => void; onReset: () => void; onUpdated: (account: PlatformAccount) => void; onRefresh: () => void; onRemove: () => void;
}) {
  const { permissions, user, refresh } = useAuth();
  const { notify, confirm } = useFeedback();
  const canManage = permissions.includes("identity:manage"), person = entry.person, account = entry.account;
  const savedRole = account ? accountRole(account).value : "member";
  const [role, setRole] = useState<string>(savedRole), [saving, setSaving] = useState(false);
  const locked = useRef(false);
  const disabled = busy || saving;
  useEffect(() => setRole(savedRole), [savedRole]);
  const close = async () => {
    if (disabled) return;
    if (role !== savedRole && !await confirm("放弃角色修改？", "尚未保存的角色调整将不会生效。", "放弃修改")) return;
    onClose();
  };
  const save = async () => {
    if (!account || locked.current || role === savedRole) return;
    locked.current = true; setSaving(true);
    const confirmed = async (updated: PlatformAccount) => {
      onUpdated(updated); notify("角色已更新。"); notifyAuthChanged(); await refresh();
    };
    try {
      const updated = await requestJson<PlatformAccount>(`/api/v1/auth/users/${encodeURIComponent(account.id)}/roles`, { method: "PATCH", body: JSON.stringify({ roles: [role] }) });
      await confirmed(updated);
    } catch (error) {
      const uncertain = !(error instanceof ApiError) || error.status === undefined || error.status >= 500 || error.status >= 200 && error.status < 300;
      if (!uncertain) notify(error.message, true);
      else {
        // A lost response may already have committed. Reconcile by reading;
        // never resend the role mutation automatically.
        notifyAuthChanged();
        try {
          const accounts = await requestJson<PlatformAccount[]>("/api/v1/auth/users", { cache: "no-store" });
          const actual = accounts.find(item => item.id === account.id);
          if (actual?.roles.length === 1 && actual.roles[0] === role) await confirmed(actual);
          else { if (actual) onUpdated(actual); notify("尚未确认角色变更，请稍后刷新账号核对。", true); }
        } catch { notify("保存结果未确认，请刷新账号后核对。", true); }
      }
    }
    finally { locked.current = false; setSaving(false); }
  };
  return createPortal(<Dialog id="personnel-manage-dialog" titleId="personnel-manage-title" className="personnel-drawer" backdropClassName="personnel-drawer-backdrop" onClose={() => void close()}>
    <header className="personnel-drawer-head"><div><span>人员管理</span><h2 id="personnel-manage-title">{entry.name}</h2></div><CloseButton disabled={disabled} onClick={() => void close()} /></header>
    <div className="personnel-drawer-body">
      <section aria-labelledby="personnel-profile-title"><h3 id="personnel-profile-title">人员资料</h3><dl className="personnel-profile">
        <div><dt>部门</dt><dd>{entry.department}</dd></div>
        {person ? <><div><dt>职位</dt><dd>{person.position || "未填写"}</dd></div><div><dt>钉钉 userId</dt><dd>{person.userId || "未匹配"}</dd></div><div><dt>工号</dt><dd>{person.jobNumber || "未填写"}</dd></div><div><dt>人员状态</dt><dd>{person.archivedAt ? "已归档" : person.departedAt ? "已离册" : person.enabled ? "已启用" : "已停用"}</dd></div></> : <div><dt>绑定信息</dt><dd>{account?.personnelUserId ? "对应人员不在当前名册，登录账号仍保留。" : "独立的系统账号"}</dd></div>}
      </dl></section>
      {canManage && <section className="personnel-account-settings" aria-labelledby="personnel-account-title"><h3 id="personnel-account-title">登录账号</h3>{account ? <>
        <dl className="personnel-profile"><div><dt>登录名</dt><dd>{account.username}</dd></div><div><dt>账号状态</dt><dd>{account.active ? "已启用" : "已停用"}{account.passwordChangeRequired ? " · 登录后需修改密码" : ""}</dd></div></dl>
        <Select id={`role-${account.id}`} label={`${entry.name}的角色`} value={role} options={accountRoleOptions} disabled={disabled} onChange={setRole} />
        <div className="personnel-account-actions"><button type="button" className="btn primary" disabled={disabled || role === savedRole} aria-busy={saving} onClick={() => void save()}>保存角色</button>{user?.roles.includes("super_admin") && user.id !== account.id && <button type="button" className="btn" aria-label={`重置 ${entry.name} 的密码`} disabled={disabled} onClick={onReset}><Icon name="key" />重置密码</button>}</div>
      </> : <><p>{accountsReady ? "尚未创建登录账号，创建后自动生成初始密码。" : "账号信息尚未读取完成。"}</p><button type="button" className="btn primary" data-personnel-account={person?.id} aria-label={`为 ${entry.name} 创建账号`} disabled={disabled || !accountsReady || !person?.enabled || !person.userId} onClick={onCreate}>创建账号</button></>}</section>}
    </div>
    <footer className="personnel-drawer-footer">{person && <><button type="button" className="btn" data-personnel-refresh={person.id} aria-label={`刷新人员 ${person.name}`} disabled={disabled} onClick={onRefresh}>刷新资料</button>{!person.archivedAt && <button type="button" className="btn personnel-remove" data-personnel-delete={person.id} aria-label={`归档人员 ${person.name}`} disabled={disabled} onClick={onRemove}>归档人员</button>}</>}<button type="button" className="btn" disabled={disabled} onClick={() => void close()}>关闭</button></footer>
  </Dialog>, document.body);
}
