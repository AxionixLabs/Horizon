import { useRef, useState } from "react";
import { defaultGalaxyLinks, type GalaxyLinks } from "../../../src/release-testing/galaxy-links.js";
import type { WorkflowBoard } from "../../../src/release-testing/types.js";
import { useAuth } from "../../app/auth.js";
import { requestJson } from "../../shared/api.js";
import { useFeedback } from "../../shared/FeedbackProvider.js";
import type { BoardStore } from "../testing/board-store.js";
import { SettingsSection } from "./SettingsSection.js";
import { Select } from "../../shared/Select.js";
import { ProjectLogo } from "../../shared/BrandIcon.js";
import "./galaxy-links-settings.css";

export function GalaxyLinksSettings({ board, store, active }: { board: WorkflowBoard; store: BoardStore; active: boolean }) {
  const { permissions } = useAuth(), { notify } = useFeedback();
  const [draft, setDraft] = useState<GalaxyLinks>(), [saving, setSaving] = useState(false);
  const [selectedId, setSelectedId] = useState("");
  const locked = useRef(false), saved = board.galaxyLinks ?? defaultGalaxyLinks(), value = draft ?? saved;
  const projects = board.projects.filter(project => project.business === "productivity");
  const selected = projects.find(project => project.id === selectedId) ?? projects[0];
  const disabled = !active || !permissions.includes("settings:write") || saving;
  const change = (patch: Partial<GalaxyLinks>) => setDraft({ ...value, ...patch });
  const save = async () => {
    if (disabled || !draft || locked.current) return;
    locked.current = true; setSaving(true);
    try {
      const result = await requestJson<GalaxyLinks>("/api/v1/management/galaxy-links", { method: "PATCH", body: JSON.stringify({ ...draft,
        projectUrls: Object.fromEntries(projects.map(project => [project.id, draft.projectUrls[project.id] ?? ""])) }) });
      store.updateBoard(current => ({ ...current, galaxyLinks: result })); setDraft(undefined);
      notify("星图跳转地址已保存");
      try { await store.refresh({ background: true }); } catch { notify("配置已保存，刷新暂未完成", true); }
    } catch (error) { notify(error instanceof Error ? error.message : "保存失败，请重试", true); }
    finally { locked.current = false; setSaving(false); }
  };
  return <SettingsSection id="galaxy-links" title="星图跳转" description="效能平台星球、黑洞与超新星的访问地址">
    {open => <form className="galaxy-links-form" onSubmit={event => { event.preventDefault(); void save(); }} aria-busy={saving}>
      <fieldset disabled={disabled || !open}>
        <div className="galaxy-project-link">
          <Select id="galaxy-link-project" label="效能平台项目" searchable value={selected?.id ?? ""} disabled={disabled || !open || !projects.length} placeholder="暂无效能平台项目"
            options={projects.map(project => ({ value: project.id, label: project.name, icon: <ProjectLogo project={project} /> }))} onChange={setSelectedId} />
          <label><span>项目跳转地址</span><input type="url" aria-label="项目跳转地址" disabled={!selected} maxLength={2048} placeholder={selected ? "https://…" : "请先在平台配置中添加效能平台项目"} value={selected ? value.projectUrls[selected.id] ?? "" : ""} onChange={event => { if (selected) change({ projectUrls: { ...value.projectUrls, [selected.id]: event.target.value } }); }} /></label>
        </div>
        <label><span>黑洞</span><input type="url" aria-label="黑洞跳转地址" maxLength={2048} value={value.blackHoleUrl} onChange={event => change({ blackHoleUrl: event.target.value })} /></label>
        <label><span>超新星</span><input type="url" aria-label="超新星跳转地址" maxLength={2048} value={value.supernovaUrl} onChange={event => change({ supernovaUrl: event.target.value })} /></label>
      </fieldset>
      <div className="galaxy-links-footer"><p>在新标签页打开。清空地址后停用跳转。</p><div>
        {draft && <button type="button" className="btn" disabled={saving} onClick={() => setDraft(undefined)}>取消修改</button>}
        <button type="submit" className="btn primary" disabled={disabled || !open || !draft}>{saving ? "保存中…" : "保存跳转地址"}</button>
      </div></div>
    </form>}
  </SettingsSection>;
}
