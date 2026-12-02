import { useRef, useState } from "react";
import { APPLICATION_NAME_MAX_LENGTH, BUILTIN_APPLICATION_IDS, defaultApplicationSettings, type BuiltinApplicationId, type ApplicationSettings as Settings, type ApplicationSettingsChange } from "../../../src/release-testing/application-settings.js";
import type { DeliveryProject, WorkflowBoard } from "../../../src/release-testing/types.js";
import { useAuth } from "../../app/auth.js";
import { modules, type IconName } from "../../app/modules.js";
import { requestJson } from "../../shared/api.js";
import { useFeedback } from "../../shared/FeedbackProvider.js";
import { PersonSelect } from "../../shared/PersonSelect.js";
import { ProjectLogo } from "../../shared/BrandIcon.js";
import { Icon } from "../../shared/Icon.js";
import { Select, type SelectOption } from "../../shared/Select.js";
import type { BoardStore } from "../testing/board-store.js";
import { taskPersonnelOptions } from "../testing/task-personnel.js";
import { SettingsSection } from "./SettingsSection.js";
import "./application-settings.css";

type Entry = { id: string; name: string; ownerId: string } & (
  | { kind: "project"; project: DeliveryProject; url: string }
  | { kind: "module"; moduleId: BuiltinApplicationId; projectId: string; href: string; icon: IconName }
  | { kind: "black-hole" | "supernova"; displayName: string; url: string }
);
interface Props { board: WorkflowBoard; store: BoardStore; active: boolean }

function ApplicationEditor({ entry, board, store, disabled, onClose }: Omit<Props, "active"> & { entry: Entry; disabled: boolean; onClose: () => void }) {
  const initial = useRef({ revision: board.applicationSettings?.revision ?? 0, url: entry.kind === "module" ? "" : entry.url, ownerId: entry.ownerId, projectId: entry.kind === "module" ? entry.projectId : "", name: "displayName" in entry ? entry.displayName : "" });
  const [url, setUrl] = useState(initial.current.url), [ownerId, setOwnerId] = useState(initial.current.ownerId);
  const [projectId, setProjectId] = useState(initial.current.projectId);
  const [name, setName] = useState(initial.current.name);
  const [saving, setSaving] = useState(false), [error, setError] = useState("");
  const locked = useRef(false), { notify } = useFeedback();
  const changed = url !== initial.current.url || ownerId !== initial.current.ownerId || projectId !== initial.current.projectId || name.trim() !== initial.current.name;
  const hasOwner = entry.kind === "project" || entry.kind === "module";
  const projectOptions: SelectOption[] = [{ value: "", label: "不关联项目" }, ...board.projects.filter(project => project.business === "productivity").map(project => ({ value: project.id, label: project.name }))];
  if (projectId && !projectOptions.some(option => option.value === projectId)) projectOptions.push({ value: projectId, label: "项目已移除或分类已变化", disabled: true });
  const stale = initial.current.revision !== (board.applicationSettings?.revision ?? 0);
  const save = async () => {
    if (disabled || !changed || saving || locked.current || stale || !hasOwner && !name.trim()) return;
    locked.current = true; setSaving(true); setError("");
    const change: ApplicationSettingsChange = entry.kind === "project"
      ? { kind: "project", projectId: entry.project.id, ownerId, url, revision: initial.current.revision }
      : entry.kind === "module" ? { kind: "module", moduleId: entry.moduleId, ownerId, projectId, revision: initial.current.revision }
      : { kind: entry.kind, name, url, revision: initial.current.revision };
    try {
      const result = await requestJson<Settings>("/api/v1/management/application-settings", { method: "PATCH", body: JSON.stringify(change) });
      store.updateBoard(current => ({ ...current, applicationSettings: result }));
      notify("应用配置已保存"); onClose();
      void store.refresh({ background: true }).catch(() => notify("配置已保存，刷新暂未完成", true));
    } catch (error) { setError(error instanceof Error ? error.message : "保存失败，请重试"); }
    finally { locked.current = false; setSaving(false); }
  };
  return <form id={`application-editor-${entry.id}`} className="application-editor" aria-label={`编辑 ${entry.name}`} onSubmit={event => { event.preventDefault(); void save(); }}>
    <fieldset disabled={disabled || saving} className="application-fields">
      {hasOwner && <PersonSelect id={`application-owner-${entry.id}`} label="负责人" value={ownerId} disabled={disabled || saving}
        options={taskPersonnelOptions(board.personnel ?? [], ownerId ? [ownerId] : [])} placeholder="未设置" onChange={setOwnerId} />}
      {!hasOwner && <label className="application-field"><span>显示名称</span><input type="text" aria-label="显示名称" required maxLength={APPLICATION_NAME_MAX_LENGTH} value={name} onChange={event => setName(event.target.value)} /></label>}
      {entry.kind === "module" ? <Select id={`application-project-${entry.id}`} label="关联项目" value={projectId} options={projectOptions} searchable disabled={disabled || saving} placeholder="不关联项目" onChange={setProjectId} />
        : <label className="application-field"><span>访问地址</span><input type="url" aria-label="访问地址" maxLength={2048} value={url} placeholder="https://…" onChange={event => setUrl(event.target.value)} /></label>}
    </fieldset>
    <div className="application-editor-footer"><p>{entry.kind === "module" ? "关联项目后显示最近任务" : entry.kind === "project" ? "悬浮内容自动显示最近更新的任务" : "清空地址后停用跳转"}</p><div>
      <button type="button" className="btn" disabled={saving} onClick={onClose}>取消</button>
      <button type="submit" className="btn primary application-save" disabled={disabled || saving || !changed || stale || !hasOwner && !name.trim()} aria-busy={saving}><span>保存</span></button>
    </div></div>
    {(error || stale) && <p className="application-error" role="alert">{stale ? "配置已更新，请取消后重新编辑" : error}</p>}
  </form>;
}

export function ApplicationSettings({ board, store, active }: Props) {
  const { permissions } = useAuth();
  const [editing, setEditing] = useState("");
  const settings = board.applicationSettings ?? defaultApplicationSettings();
  const projects: Entry[] = board.projects.filter(project => project.business === "productivity").map(project => ({
    id: project.id, name: project.name, project, kind: "project", url: settings.projectUrls[project.id] ?? "", ownerId: settings.projectOwnerIds[project.id] ?? "",
  }));
  const builtins: Entry[] = BUILTIN_APPLICATION_IDS.flatMap(id => {
    const module = modules.find(module => module.id === id), saved = settings.modules?.[id];
    return module ? [{ kind: "module" as const, moduleId: id, id: `module-${id}`, name: module.title, href: module.href, icon: module.icon, ownerId: saved?.ownerId ?? "", projectId: saved?.projectId ?? "" }] : [];
  });
  const links: Entry[] = [{ id: "black-hole", name: "黑洞", kind: "black-hole", displayName: settings.blackHoleName, url: settings.blackHoleUrl, ownerId: "" },
    { id: "supernova", name: "超新星", kind: "supernova", displayName: settings.supernovaName, url: settings.supernovaUrl, ownerId: "" }];
  const entries = [...projects, ...builtins, ...links], selected = entries.find(entry => entry.id === editing);
  const disabled = !active || !permissions.includes("settings:write");
  return <SettingsSection id="applications" title="应用配置" description="配置效能项目负责人和访问入口">
    {open => <div className="application-settings-list">
      {entries.map(entry => {
        const owner = board.personnel?.find(person => person.id === entry.ownerId);
        const hasOwner = entry.kind === "project" || entry.kind === "module";
        return <div key={entry.id} className={`application-entry${entry.id === "black-hole" ? " application-entry-separator" : ""}`} data-application={entry.id}>
          <div className="application-row">
            <div className="application-name">{entry.kind === "project" ? <ProjectLogo project={entry.project} /> : entry.kind === "module" ? <Icon name={entry.icon} /> : null}<strong title={entry.name}>{entry.name}</strong></div>
            {hasOwner ? <span className="application-owner" title={owner?.name}>{owner?.enabled ? owner.name : entry.ownerId ? "人员已停用或移除" : "未设置负责人"}</span>
              : "displayName" in entry && <span className="application-display-name" title={entry.displayName}>{entry.displayName}</span>}
            <span className="application-url" title={entry.kind === "module" ? entry.href : entry.url}>{entry.kind === "module" ? "站内入口" : entry.url || "未设置访问地址"}</span>
            <button className="btn application-edit" type="button" disabled={disabled || !open || Boolean(selected)} aria-label={`编辑 ${entry.name}`}
              aria-expanded={selected?.id === entry.id} aria-controls={selected?.id === entry.id ? `application-editor-${entry.id}` : undefined} onClick={() => setEditing(entry.id)}>编辑</button>
          </div>
          {selected?.id === entry.id && <ApplicationEditor key={entry.id} entry={entry} board={board} store={store} disabled={disabled || !open} onClose={() => setEditing("")} />}
        </div>;
      })}
    </div>}
  </SettingsSection>;
}
