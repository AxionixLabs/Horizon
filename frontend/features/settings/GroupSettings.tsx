import { useEffect, useRef, useState } from "react";
import { requestJson } from "../../shared/api.js";
import { useFeedback } from "../../shared/FeedbackProvider.js";
import { Select } from "../../shared/Select.js";
import { PersonSelect } from "../../shared/PersonSelect.js";
import { Icon } from "../../shared/Icon.js";
import { useAuth } from "../../app/auth.js";
import { type PlatformAccount as User } from "../../app/account-types.js";
import "./group-settings.css";

type Group = { id: string; name: string; description: string; permissions: string[]; memberIds: string[] };
const permissionLabels: Record<string, string> = {
  "management:read": "任务查看", "task:create": "新建任务（管理员）", "task:delete": "删除任务（仅超级管理员）",
  "task:progress:write": "任务推进（管理员）", "task:status:write": "测试进度状态", "task:assignees:write": "任务人员（管理员）",
  "task:content:write": "任务内容编辑", "task:evidence:upload": "附件上传", "task:reorder": "任务排序",
  "project:manage": "项目管理（管理员）", "settings:read": "设置访问（管理员）", "settings:write": "设置编辑（管理员）",
  "report:read": "报告查看", "report:generate": "报告生成", "report:rules:write": "报告规则编辑（管理员）",
  "weekly-report:read": "智能周报访问", "weekly-report:operate": "智能周报写回与连接修复",
  "audit:read": "审计查看", "notification:manage": "通知管理（管理员）",
};

function GroupEditor({ group, users, accountsReady, options, onSaved, onRemoved }: { group: Group; users: User[]; accountsReady: boolean; options: string[]; onSaved: (group: Group) => void; onRemoved: (id: string) => void }) {
  const { notify, confirm } = useFeedback();
  const [draft, setDraft] = useState(group), [action, setAction] = useState<"save" | "remove">();
  const pending = useRef(false);
  const busy = action !== undefined;
  useEffect(() => setDraft(group), [group]);
  const save = async () => {
    if (pending.current) return;
    pending.current = true; setAction("save");
    try {
      const saved = await requestJson<Group>(`/api/v1/auth/groups/${encodeURIComponent(group.id)}`, { method: "PATCH", body: JSON.stringify(draft) });
      onSaved(saved); notify("分组已保存，权限将在成员下一次请求时生效。");
    }
    catch (error) { notify(error instanceof Error ? error.message : "保存失败", true); }
    finally { pending.current = false; setAction(undefined); }
  };
  const remove = async () => {
    if (pending.current) return;
    pending.current = true;
    if (!await confirm("删除权限分组", `删除“${group.name}”后，成员通过该组获得的权限将被撤销。`, "删除分组")) { pending.current = false; return; }
    setAction("remove");
    try { await requestJson(`/api/v1/auth/groups/${encodeURIComponent(group.id)}`, { method: "DELETE" }); onRemoved(group.id); notify("分组已删除。"); }
    catch (error) { notify(error instanceof Error ? error.message : "删除失败", true); }
    finally { pending.current = false; setAction(undefined); }
  };
  return <article className="group-card" aria-label={group.name} aria-busy={busy}>
    <div className="auth-fields"><label>分组名称<input value={draft.name} maxLength={80} disabled={busy} onChange={event => setDraft({ ...draft, name: event.target.value })} /></label><label>说明<input value={draft.description} maxLength={500} placeholder="选填，说明分组用途" disabled={busy} onChange={event => setDraft({ ...draft, description: event.target.value })} /></label></div>
    <div className="group-selects"><PersonSelect id={`group-members-${group.id}`} label="成员" multiple value={draft.memberIds} disabled={busy || !accountsReady} options={users.map(user => ({ value: user.id, label: `${user.displayName} · ${user.username}` }))} onChange={memberIds => setDraft({ ...draft, memberIds })} />
      <Select id={`group-permissions-${group.id}`} label="权限" multiple searchable value={draft.permissions} disabled={busy} options={options.map(permission => ({ value: permission, label: permissionLabels[permission] ?? permission }))} onChange={permissions => setDraft({ ...draft, permissions })} /></div>
    <div className="group-card-footer"><small>{draft.memberIds.length} 位成员 · {draft.permissions.length} 项权限</small><div className="auth-actions"><button type="button" className="btn group-remove" disabled={busy} aria-busy={action === "remove"} onClick={() => void remove()}>{action === "remove" ? "删除中…" : "删除分组"}</button><button type="button" className="btn primary" disabled={busy || !accountsReady || !draft.name.trim()} aria-busy={action === "save"} onClick={() => void save()}>{action === "save" ? "保存中…" : "保存分组"}</button></div></div>
  </article>;
}
export function GroupSettings({ accounts }: { accounts?: User[] }) {
  const { permissions, refresh: refreshAuth } = useAuth();
  const { notify } = useFeedback();
  const [groups, setGroups] = useState<Group[]>([]), [options, setOptions] = useState<string[]>([]);
  const users = accounts ?? [];
  const [name, setName] = useState(""), [creating, setCreating] = useState(false);
  const [loading, setLoading] = useState(true), [loadError, setLoadError] = useState(false), [reload, setReload] = useState(0), [nameError, setNameError] = useState("");
  const nameInput = useRef<HTMLInputElement>(null), creatingRef = useRef(false);
  const canManage = permissions.includes("group:manage");
  useEffect(() => {
    if (!canManage) return;
    const controller = new AbortController();
    setLoading(true); setLoadError(false);
    void requestJson<{ groups: Group[]; users: User[]; permissions: string[] }>("/api/v1/auth/groups", { signal: controller.signal })
      .then(value => { if (!controller.signal.aborted) { setGroups(value.groups); setOptions(value.permissions); } })
      .catch(() => { if (!controller.signal.aborted) setLoadError(true); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [canManage, reload]);
  if (!canManage) return null;
  const create = async () => {
    if (creatingRef.current || loading || loadError) return;
    if (!name.trim()) { setNameError("请输入分组名称"); nameInput.current?.focus({ preventScroll: true }); return; }
    creatingRef.current = true; setCreating(true); setNameError("");
    try {
      const group = await requestJson<Group>("/api/v1/auth/groups", { method: "POST", body: JSON.stringify({ name: name.trim(), permissions: [] }) });
      setGroups(current => [...current, group]); setName(""); notify("分组已创建，请选择成员和权限。");
    } catch (error) { notify(error instanceof Error ? error.message : "创建分组失败", true); }
    finally { creatingRef.current = false; setCreating(false); }
  };
  return <div className="access-settings" id="settings-access">
    {loadError && <div className="access-load-error" role="alert"><span>读取权限设置失败，请重试</span><button type="button" className="btn" onClick={() => setReload(value => value + 1)}>重新读取</button></div>}
    <section className="access-groups" aria-labelledby="access-groups-title"><header className="access-heading"><div><h3 id="access-groups-title">权限分组</h3><p>按组授权，让成员获得对应页面和操作权限</p></div><span>{loading ? "读取中…" : `${groups.length} 个分组`}</span></header>
      <form className="group-create" noValidate onSubmit={event => { event.preventDefault(); void create(); }}><label htmlFor="new-group-name">分组名称<input id="new-group-name" ref={nameInput} value={name} maxLength={80} disabled={creating || loading || loadError} aria-invalid={!!nameError} aria-describedby="new-group-help" onChange={event => { setName(event.target.value); setNameError(""); }} placeholder="例如：周报白名单" /></label><button type="submit" className="btn primary" disabled={creating || loading || loadError} aria-busy={creating}>{creating ? "创建中…" : "新增分组"}</button><p id="new-group-help" className="group-create-help" data-error={!!nameError} aria-live="polite">{nameError || "创建后选择成员与权限，保存后生效"}</p></form>
      <div className="group-list">{groups.map(group => <GroupEditor key={group.id} group={group} users={users} accountsReady={!!accounts} options={options} onSaved={saved => { setGroups(current => current.map(item => item.id === saved.id ? saved : item)); void refreshAuth(); }} onRemoved={id => { setGroups(current => current.filter(item => item.id !== id)); void refreshAuth(); }} />)}</div>
      {!loading && !loadError && !groups.length && <div className="access-empty"><Icon name="lock" /><div><strong>还没有权限分组</strong><p>建立分组后，可为指定成员开放智能周报等权限</p></div></div>}
    </section>
  </div>;
}
