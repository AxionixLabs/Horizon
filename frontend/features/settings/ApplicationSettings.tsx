import { useRef, useState } from "react";
import { defaultApplicationSettings, type ApplicationSettings as Settings, type ApplicationSettingsChange } from "../../../src/release-testing/application-settings.js";
import type { DeliveryProject, WorkflowBoard } from "../../../src/release-testing/types.js";
import { useAuth } from "../../app/auth.js";
import { requestJson } from "../../shared/api.js";
import { useFeedback } from "../../shared/FeedbackProvider.js";
import { PersonSelect } from "../../shared/PersonSelect.js";
import { ProjectLogo } from "../../shared/BrandIcon.js";
import type { BoardStore } from "../testing/board-store.js";
import { taskPersonnelOptions } from "../testing/task-personnel.js";
import { SettingsSection } from "./SettingsSection.js";
import "./application-settings.css";

type Entry = { id: string; name: string; url: string; ownerId: string; project?: DeliveryProject; kind: ApplicationSettingsChange["kind"] };
interface Props { board: WorkflowBoard; store: BoardStore; active: boolean }

function ApplicationEditor({ entry, board, store, disabled, onClose }: Omit<Props, "active"> & { entry: Entry; disabled: boolean; onClose: () => void }) {
  const initial = useRef({ revision: board.applicationSettings?.revision ?? 0, url: entry.url, ownerId: entry.ownerId });
  const [url, setUrl] = useState(initial.current.url), [ownerId, setOwnerId] = useState(initial.current.ownerId);
  const [saving, setSaving] = useState(false), [error, setError] = useState("");
  const locked = useRef(false), { notify } = useFeedback();
  const changed = url !== initial.current.url || ownerId !== initial.current.ownerId;
  const stale = initial.current.revision !== (board.applicationSettings?.revision ?? 0);
  const save = async () => {
    if (disabled || !changed || saving || locked.current || stale) return;
    locked.current = true; setSaving(true); setError("");
    const change: ApplicationSettingsChange = entry.project
      ? { kind: "project", projectId: entry.project.id, ownerId, url, revision: initial.current.revision }
      : { kind: entry.kind as "black-hole" | "supernova", url, revision: initial.current.revision };
    try {
      const result = await requestJson<Settings>("/api/v1/management/application-settings", { method: "PATCH", body: JSON.stringify(change) });
      store.updateBoard(current => ({ ...current, applicationSettings: result }));
      notify("应用配置已保存"); onClose();
      void store.refresh({ background: true }).catch(() => notify("配置已保存，刷新暂未完成", true));
    } catch (error) { setError(error instanceof Error ? error.message : "保存失败，请重试"); }
    finally { locked.current = false; setSaving(false); }
  };
  return <form id={`application-editor-${entry.id}`} className="application-editor" aria-label={`编辑 ${entry.name}`} onSubmit={event => { event.preventDefault(); void save(); }}>
    <fieldset disabled={disabled || saving} className={entry.project ? "application-fields" : "application-fields application-fields-link"}>
      {entry.project && <PersonSelect id={`application-owner-${entry.id}`} label="负责人" value={ownerId} disabled={disabled || saving}
        options={taskPersonnelOptions(board.personnel ?? [], ownerId ? [ownerId] : [])} placeholder="未设置" onChange={setOwnerId} />}
      <label className="application-url-field"><span>访问地址</span><input type="url" aria-label="访问地址" maxLength={2048} value={url} placeholder="https://…" onChange={event => setUrl(event.target.value)} /></label>
    </fieldset>
    <div className="application-editor-footer"><p>{entry.project ? "悬浮内容自动显示最近更新的任务" : "清空地址后停用跳转"}</p><div>
      <button type="button" className="btn" disabled={saving} onClick={onClose}>取消</button>
      <button type="submit" className="btn primary application-save" disabled={disabled || saving || !changed || stale} aria-busy={saving}><span>保存</span></button>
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
  const links: Entry[] = [{ id: "black-hole", name: "黑洞", kind: "black-hole", url: settings.blackHoleUrl, ownerId: "" },
    { id: "supernova", name: "超新星", kind: "supernova", url: settings.supernovaUrl, ownerId: "" }];
  const entries = [...projects, ...links], selected = entries.find(entry => entry.id === editing);
  const disabled = !active || !permissions.includes("settings:write");
  return <SettingsSection id="applications" title="应用配置" description="配置效能项目负责人和访问入口">
    {open => <div className="application-settings-list">
      {!projects.length && <p className="application-empty">在平台配置中添加效能项目后，可在这里配置负责人和访问入口</p>}
      {entries.map(entry => {
        const owner = board.personnel?.find(person => person.id === entry.ownerId);
        return <div key={entry.id} className={`application-entry${entry.id === "black-hole" ? " application-entry-separator" : ""}`} data-application={entry.id}>
          <div className={`application-row${entry.project ? "" : " application-row-link"}`}>
            <div className="application-name">{entry.project && <ProjectLogo project={entry.project} />}<strong title={entry.name}>{entry.name}</strong></div>
            {entry.project && <span className="application-owner" title={owner?.name}>{owner?.enabled ? owner.name : entry.ownerId ? "人员已停用或移除" : "未设置负责人"}</span>}
            <span className="application-url" title={entry.url}>{entry.url || "未设置访问地址"}</span>
            <button className="btn application-edit" type="button" disabled={disabled || !open || Boolean(selected)} aria-label={`编辑 ${entry.name}`}
              aria-expanded={selected?.id === entry.id} aria-controls={selected?.id === entry.id ? `application-editor-${entry.id}` : undefined} onClick={() => setEditing(entry.id)}>编辑</button>
          </div>
          {selected?.id === entry.id && <ApplicationEditor key={entry.id} entry={entry} board={board} store={store} disabled={disabled || !open} onClose={() => setEditing("")} />}
        </div>;
      })}
    </div>}
  </SettingsSection>;
}
