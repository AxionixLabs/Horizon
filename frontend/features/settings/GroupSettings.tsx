import { useEffect, useState } from "react";
import { requestJson } from "../../shared/api.js";
import { useFeedback } from "../../shared/FeedbackProvider.js";
import { Select } from "../../shared/Select.js";
import { useAuth } from "../../app/auth.js";
import { SettingsSection } from "./SettingsSection.js";

type Group = { id: string; name: string; description: string; permissions: string[]; memberIds: string[] };
type User = { id: string; username: string; displayName: string; roles: string[] };
const permissionLabels: Record<string, string> = {
  "management:read": "任务查看", "task:create": "新建任务（管理员）", "task:delete": "删除任务（管理员）",
  "task:progress:write": "任务推进（管理员）", "task:assignees:write": "任务人员（管理员）",
  "task:content:write": "任务内容编辑", "task:evidence:upload": "附件上传", "task:reorder": "任务排序",
  "project:manage": "项目管理（管理员）", "settings:read": "设置访问（管理员）", "settings:write": "设置编辑（管理员）",
  "report:read": "报告查看", "report:generate": "报告生成", "report:rules:write": "报告规则编辑（管理员）",
  "weekly-report:read": "智能周报访问", "weekly-report:operate": "智能周报写回与连接修复",
  "audit:read": "审计查看", "notification:manage": "通知管理（管理员）",
};
const roleOptions = [{ value: "member", label: "普通人员" }, { value: "admin", label: "管理员" }, { value: "super_admin", label: "超级管理员" }];

function GroupEditor({ group, users, options, refresh }: { group: Group; users: User[]; options: string[]; refresh: () => Promise<void> }) {
  const { notify, confirm } = useFeedback();
  const [draft, setDraft] = useState(group), [busy, setBusy] = useState(false);
  useEffect(() => setDraft(group), [group]);
  const save = async () => {
    if (busy) return;
    setBusy(true);
    try { await requestJson(`/api/v1/auth/groups/${encodeURIComponent(group.id)}`, { method: "PATCH", body: JSON.stringify(draft) }); await refresh(); notify("分组已保存，权限将在成员下一次请求时生效。"); }
    catch (error) { notify(error instanceof Error ? error.message : "保存失败", true); }
    finally { setBusy(false); }
  };
  const remove = async () => {
    if (busy || !await confirm("删除权限分组", `删除“${group.name}”后，成员通过该组获得的权限将被撤销。`, "删除分组")) return;
    setBusy(true);
    try { await requestJson(`/api/v1/auth/groups/${encodeURIComponent(group.id)}`, { method: "DELETE" }); await refresh(); notify("分组已删除。"); }
    catch (error) { notify(error instanceof Error ? error.message : "删除失败", true); }
    finally { setBusy(false); }
  };
  return <article className="group-card"><div className="auth-fields"><label>分组名称<input value={draft.name} disabled={busy} onChange={event => setDraft({ ...draft, name: event.target.value })} /></label><label>说明<input value={draft.description} disabled={busy} onChange={event => setDraft({ ...draft, description: event.target.value })} /></label></div>
    <Select id={`group-members-${group.id}`} label="成员" multiple searchable value={draft.memberIds} disabled={busy} options={users.map(user => ({ value: user.id, label: `${user.displayName} · ${user.username}` }))} onChange={memberIds => setDraft({ ...draft, memberIds })} />
    <Select id={`group-permissions-${group.id}`} label="权限" multiple searchable value={draft.permissions} disabled={busy} options={options.map(permission => ({ value: permission, label: permissionLabels[permission] ?? permission }))} onChange={permissions => setDraft({ ...draft, permissions })} />
    <div className="auth-actions"><button className="btn" disabled={busy} onClick={() => void remove()}>删除分组</button><button className="btn primary" disabled={busy || !draft.name.trim()} onClick={() => void save()}>保存分组</button></div>
  </article>;
}
export function GroupSettings() {
  const { permissions, refresh: refreshAuth } = useAuth();
  const { notify } = useFeedback();
  const [groups, setGroups] = useState<Group[]>([]), [users, setUsers] = useState<User[]>([]), [options, setOptions] = useState<string[]>([]);
  const [name, setName] = useState(""), [busy, setBusy] = useState(false);
  const [account, setAccount] = useState({ username: "", displayName: "", password: "", role: "member" });
  const load = async () => {
    const value = await requestJson<{ groups: Group[]; users: User[]; permissions: string[] }>("/api/v1/auth/groups");
    setGroups(value.groups); setUsers(value.users); setOptions(value.permissions);
  };
  useEffect(() => { if (permissions.includes("group:manage")) void load().catch(() => notify("读取权限设置失败，请刷新重试。", true)); }, [permissions]);
  if (!permissions.includes("group:manage")) return null;
  const perform = async (run: () => Promise<unknown>, message: string) => {
    if (busy) return;
    setBusy(true);
    try { await run(); await load(); notify(message); }
    catch (error) { notify(error instanceof Error ? error.message : "操作失败", true); }
    finally { setBusy(false); }
  };
  return <SettingsSection id="access" title="账号与权限" description="超管管理账号、角色和自定义分组。智能周报仅向获授权的分组开放。">{() => <div className="access-settings">
    <section><h3>平台账号</h3><div className="auth-fields"><label>账号<input value={account.username} autoComplete="off" onChange={event => setAccount({ ...account, username: event.target.value })} /></label><label>姓名<input value={account.displayName} onChange={event => setAccount({ ...account, displayName: event.target.value })} /></label><label>初始密码<input type="password" autoComplete="new-password" minLength={12} value={account.password} onChange={event => setAccount({ ...account, password: event.target.value })} placeholder="至少 12 个字符" /></label><Select id="account-role" label="角色" value={account.role} options={roleOptions} onChange={role => setAccount({ ...account, role })} /></div>
      <div className="auth-actions"><button className="btn primary" disabled={busy || !account.username.trim() || !account.displayName.trim() || account.password.length < 12} onClick={() => void perform(async () => { await requestJson("/api/v1/auth/users", { method: "POST", body: JSON.stringify({ ...account, roles: [account.role] }) }); setAccount({ username: "", displayName: "", password: "", role: "member" }); }, "账号已创建。")}>创建账号</button></div>
      <div className="account-list">{users.map(user => <div className="account-row" key={user.id}><div><strong>{user.displayName}</strong><small>{user.username}</small></div><Select id={`role-${user.id}`} label={`${user.displayName}的角色`} value={user.roles[0] ?? "member"} options={roleOptions} disabled={busy} onChange={role => void perform(async () => { await requestJson(`/api/v1/auth/users/${encodeURIComponent(user.id)}/roles`, { method: "PATCH", body: JSON.stringify({ roles: [role] }) }); await refreshAuth(); }, "角色已更新。")} /></div>)}</div>
    </section>
    <section><h3>权限分组</h3><div className="auth-fields group-create"><label>分组名称<input value={name} onChange={event => setName(event.target.value)} placeholder="例如：周报白名单" /></label><button className="btn primary" disabled={busy || !name.trim()} onClick={() => void perform(async () => { await requestJson("/api/v1/auth/groups", { method: "POST", body: JSON.stringify({ name, permissions: [] }) }); setName(""); }, "分组已创建，请选择成员和权限。")}>新增分组</button></div><div className="group-list">{groups.map(group => <GroupEditor key={group.id} group={group} users={users} options={options} refresh={load} />)}</div></section>
  </div>}</SettingsSection>;
}
