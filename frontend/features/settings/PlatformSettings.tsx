import { lazy, Suspense, useEffect, useRef, useState, type DragEvent, type KeyboardEvent } from "react";
import type { DeliveryProject, SoftwareTarget, WorkflowBoard } from "../../../src/release-testing/types.js";
import { platformLabel, TARGET_KIND_LABELS } from "../../../src/release-testing/catalog.js";
import { PROJECT_BUSINESSES, projectCapacityError, type ProjectBusiness } from "../../../src/release-testing/project-business.js";
import { Select } from "../../shared/Select.js";
import { requestJson } from "../../shared/api.js";
import { PlatformIcon, ProjectLogo } from "../../shared/BrandIcon.js";
import { useFeedback } from "../../shared/FeedbackProvider.js";
import type { BoardStore } from "../testing/board-store.js";
import { movedIds } from "../testing/board-model.js";
import { SettingsSection } from "./SettingsSection.js";
import { SettingsAddButton, SettingsDeleteButton } from "./SettingsActionButton.js";
import { PlatformDialog } from "./PlatformDialog.js";
import { ProjectLogoDialog } from "./ProjectLogoDialog.js";
import { RegressionScopeDialog } from "./RegressionScopeDialog.js";
import type { ProjectPlanetConfiguration } from "../../../src/release-testing/project-planet.js";
import { appendTarget, projectTargets, reorderBusinessProjects, reorderTargets } from "./platform-model.js";
import "./platform-settings.css";

const ProjectPersonalizationDialog = lazy(() => import("./ProjectPersonalizationDialog.js").then(module => ({ default: module.ProjectPersonalizationDialog })));

type Scope = { kind: "projects" } | { kind: "platforms"; projectId: string };
type Action = (board: WorkflowBoard) => Promise<void>;

export function PlatformSettings({ board, store, active }: { board: WorkflowBoard; store: BoardStore; active: boolean }) {
  const { notify, confirm } = useFeedback();
  const [busy, setBusy] = useState(false), locked = useRef(false), needsRefresh = useRef(false);
  const [adding, setAdding] = useState<{ projectId?: string }>(), [logoId, setLogoId] = useState("");
  const [rename, setRename] = useState<{ id: string; name: string }>();
  const [scopeId, setScopeId] = useState("");
  const [personalizationId, setPersonalizationId] = useState("");
  const [business, setBusiness] = useState<ProjectBusiness | "">("");
  useEffect(() => { if (!active) { setAdding(undefined); setLogoId(""); setScopeId(""); setPersonalizationId(""); } }, [active]);
  const renameInput = useRef<HTMLInputElement>(null), cancelRename = useRef(false);
  const drag = useRef<{ scope: Scope; id: string } | null>(null), [dragging, setDragging] = useState(""), [over, setOver] = useState("");
  const releaseDrag = useRef<(() => void) | undefined>(undefined);
  useEffect(() => () => releaseDrag.current?.(), []);
  const run = async (action: Action, message: string, confirmation?: [string, string, string]): Promise<boolean> => {
    if (locked.current) return false;
    locked.current = true;
    try {
      if (confirmation && !await confirm(...confirmation)) return false;
      setBusy(true);
      if (needsRefresh.current) { await store.refresh(); needsRefresh.current = false; }
      const latest = store.getSnapshot().board;
      if (!latest) throw new Error("数据尚未加载，请刷新后重试");
      await action(latest);
      try { await store.refresh(); notify(message); }
      catch { needsRefresh.current = true; notify(`${message}，但列表刷新失败，请点击刷新确认。`, true); }
      return true;
    } catch (error) { notify(error instanceof Error ? error.message : "操作未完成，请重试", true); return false; }
    finally { locked.current = false; setBusy(false); }
  };
  const saveTargets = async (targets: SoftwareTarget[], newProjectBusiness?: ProjectBusiness) => {
    const saved = await requestJson<SoftwareTarget[]>("/api/v1/management/targets", { method: "PATCH", body: JSON.stringify({ targets, newProjectBusiness }) });
    store.updateBoard(current => ({ ...current, targets: saved }));
  };
  const patchProject = async (id: string, patch: { name?: string; business?: ProjectBusiness; logoDataUrl?: string | null; planet?: ProjectPlanetConfiguration; expectedUpdatedAt?: string }) => {
    const saved = await requestJson<DeliveryProject>(`/api/v1/management/projects/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify(patch) });
    store.updateBoard(current => ({ ...current, projects: current.projects.map(project => project.id === id ? saved : project) }));
  };
  const commitRename = async () => {
    if (cancelRename.current || !rename || locked.current) return;
    const name = rename.name.trim();
    if (!name) { notify("项目名称不能为空", true); renameInput.current?.focus(); return; }
    if (name === board.projects.find(project => project.id === rename.id)?.name) { setRename(undefined); return; }
    if (await run(() => patchProject(rename.id, { name }), "项目已改名，已有任务已同步。")) setRename(undefined);
    else requestAnimationFrame(() => renameInput.current?.focus({ preventScroll: true }));
  };
  const idsFor = (scope: Scope, latest: WorkflowBoard) => scope.kind === "projects" ? latest.projects.filter(project => !business || project.business === business).map(project => project.id) : projectTargets(latest, scope.projectId).map(target => target.id);
  const move = (scope: Scope, source: string, target: string) => {
    const latest = store.getSnapshot().board;
    if (!latest || !movedIds(idsFor(scope, latest), source, target)) return;
    void run(async current => {
      if (scope.kind === "platforms") {
        const targets = reorderTargets(current, scope.projectId, source, target);
        if (!targets) throw new Error("平台列表已变化，请重试");
        await saveTargets(targets);
      } else {
        const ids = reorderBusinessProjects(current, business, source, target);
        if (!ids) throw new Error("项目列表已变化，请重试");
        const projects = await requestJson<DeliveryProject[]>("/api/v1/management/projects/order", { method: "PATCH", body: JSON.stringify({ ids }) });
        store.updateBoard(value => ({ ...value, projects }));
      }
    }, `${scope.kind === "projects" ? "项目" : "平台"}顺序已保存。`);
  };
  const compatible = (scope: Scope) => drag.current?.scope.kind === scope.kind && (scope.kind === "projects" || drag.current.scope.kind === "platforms" && drag.current.scope.projectId === scope.projectId);
  const stopDrag = () => { drag.current = null; setDragging(""); setOver(""); releaseDrag.current?.(); releaseDrag.current = undefined; };
  const bind = (scope: Scope, id: string) => ({
    draggable: !busy && !rename,
    "aria-grabbed": dragging === id,
    onDragStart(event: DragEvent<HTMLElement>) {
      event.stopPropagation();
      if (locked.current || rename || (event.target as HTMLElement).closest("input, .select-field, .target-group-project-name, .target-group-logo, .target-group-add, .target-group-delete, .target-remove, .target-group-regression")) { event.preventDefault(); return; }
      releaseDrag.current?.(); releaseDrag.current = store.holdUpdates();
      drag.current = { scope, id }; setDragging(id); event.dataTransfer.setData("text/plain", id); event.dataTransfer.effectAllowed = "move";
    },
    onDragOver(event: DragEvent<HTMLElement>) { event.stopPropagation(); if (!busy && compatible(scope)) { event.preventDefault(); event.dataTransfer.dropEffect = "move"; setOver(id); } },
    onDrop(event: DragEvent<HTMLElement>) { event.stopPropagation(); if (!busy && compatible(scope)) { event.preventDefault(); const source = drag.current!.id; stopDrag(); move(scope, source, id); } },
    onDragEnd(event: DragEvent<HTMLElement>) { event.stopPropagation(); stopDrag(); },
  });
  const keyboard = (scope: Scope, id: string, event: KeyboardEvent) => {
    if (busy || !event.altKey || !["ArrowUp", "ArrowDown"].includes(event.key)) return;
    event.preventDefault(); event.stopPropagation();
    const latest = store.getSnapshot().board;
    if (!latest) return;
    const ids = idsFor(scope, latest), index = ids.indexOf(id), target = ids[index + (event.key === "ArrowUp" ? -1 : 1)];
    if (index >= 0 && target) move(scope, id, target);
  };
  const classes = (id: string) => `${dragging === id ? " dragging" : ""}${over === id ? " drop-target" : ""}`;
  const logoProject = board.projects.find(project => project.id === logoId);
  const scopeProject = board.projects.find(project => project.id === scopeId);
  const personalizationProject = board.projects.find(project => project.id === personalizationId);
  const visibleProjects = board.projects.filter(project => !business || project.business === business);
  return <SettingsSection id="platform" title="平台配置" description="管理业务、项目与适配平台" actions={() => <SettingsAddButton id="platform-add" disabled={busy || !active} onClick={event => { event.preventDefault(); setAdding({}); }}>新增平台</SettingsAddButton>}>{open => <>
    <div className="settings-platform-help"><p>拖动项目调整顺序；在项目内拖动平台调整适配平台顺序。也可聚焦拖动柄后按 Alt + ↑ / ↓。</p></div>
    <div className="project-business-filter" role="group" aria-label="按业务筛选项目">
      {[{ id: "" as const, label: "全部" }, ...PROJECT_BUSINESSES].map(item => <button type="button" key={item.id} aria-pressed={business === item.id} disabled={busy || Boolean(rename) || Boolean(dragging)} onClick={() => setBusiness(item.id)}>{item.label}<span>{board.projects.filter(project => !item.id || project.business === item.id).length}</span></button>)}
    </div>
    <div id="targets" className="targets">
      {visibleProjects.map(project => <section key={project.id} className={`target-group${classes(project.id)}`} data-group-drag={project.name} {...bind({ kind: "projects" }, project.id)}>
        <header className="target-group-head"><button className="target-group-grip" type="button" aria-label={`调整 ${project.name} 顺序`} title="拖动排序，或按 Alt + ↑ / ↓" aria-disabled={busy} onKeyDown={event => keyboard({ kind: "projects" }, project.id, event)}>⠿</button>
          <button className="target-group-logo" data-group-logo={project.name} aria-label={`编辑 ${project.name} 图标`} disabled={busy} onClick={() => setLogoId(project.id)}><ProjectLogo project={project} /></button>
          <div className="target-group-identity">{rename?.id === project.id ? <input ref={renameInput} autoFocus className="target-group-project-input" data-project-rename-input={project.id} aria-label="输入项目名称" value={rename.name} maxLength={120} disabled={busy} onChange={event => setRename({ id: project.id, name: event.target.value })} onBlur={() => void commitRename()} onKeyDown={event => { if (event.key === "Enter") { event.preventDefault(); void commitRename(); } if (event.key === "Escape") { cancelRename.current = true; setRename(undefined); } }} /> : <button className="target-group-project-name" data-project-rename={project.id} title="点击修改项目名称" disabled={busy} onClick={() => { cancelRename.current = false; setRename({ id: project.id, name: project.name }); }}>{project.name}</button>}
          <span className="target-group-count">{projectTargets(board, project.id).length} 个平台</span><div className="target-group-business"><Select id={`project-business-${project.id}`} label={`${project.name} 所属业务`} value={project.business} disabled={busy || !active} options={PROJECT_BUSINESSES.map(item => ({ value: item.id, label: item.label, disabled: item.id !== project.business && Boolean(projectCapacityError(board.projects, item.id)), description: item.id !== project.business && projectCapacityError(board.projects, item.id) ? "星系已满" : undefined }))} onChange={value => { if (value !== project.business) void run(() => patchProject(project.id, { business: value as ProjectBusiness }), "业务分类已保存。"); }} /></div></div>
          <div className="target-group-actions"><button type="button" className="target-group-regression" aria-label={`配置 ${project.name} 个性配置`} title="个性配置" disabled={busy || !active} onClick={() => setPersonalizationId(project.id)}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true"><path d="M4 7h7m4 0h5M4 17h3m4 0h9" /><circle cx="13" cy="7" r="2" /><circle cx="9" cy="17" r="2" /></svg><span>个性配置</span></button><button type="button" className="target-group-regression" aria-label={`配置 ${project.name} 通用回归范围`} title="通用回归范围" disabled={busy || !active} onClick={() => setScopeId(project.id)}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true"><path d="M8 5H5v16h14V5h-3M8 11h8M8 16h6" /><rect x="8" y="3" width="8" height="4" rx="1" /></svg><span>通用回归范围</span></button>
          <SettingsDeleteButton className="target-group-delete" data-project-delete={project.id} aria-label={`删除 ${project.name}`} disabled={busy} onClick={() => void run(async () => {
            await requestJson(`/api/v1/management/projects/${encodeURIComponent(project.id)}`, { method: "DELETE" });
            store.updateBoard(current => ({ ...current, projects: current.projects.filter(item => item.id !== project.id), targets: current.targets.filter(item => !project.targets.includes(item.id)) }));
          }, "项目已删除。", ["删除项目？", `确定删除项目“${project.name}”？项目下存在任务时无法删除。`, "确认删除"])} />
          <button className="target-group-add" data-group-add={project.name} aria-label={`为 ${project.name} 新增平台`} disabled={busy} onClick={() => setAdding({ projectId: project.id })}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg></button></div>
        </header><div className="target-group-platforms">
          {projectTargets(board, project.id).map(target => <div key={target.id} className={`target-chip${classes(target.id)}`} data-target-drag={target.id} {...bind({ kind: "platforms", projectId: project.id }, target.id)}>
            <button type="button" className="target-chip-grip" aria-label={`调整 ${project.name} ${platformLabel(target.platform)} 顺序`} aria-disabled={busy} onKeyDown={event => keyboard({ kind: "platforms", projectId: project.id }, target.id, event)}><PlatformIcon platform={target.platform} /><span>{TARGET_KIND_LABELS[target.kind]} · {platformLabel(target.platform)}</span></button>
            <button type="button" className="target-remove" data-id={target.id} aria-label={`删除 ${project.name} ${platformLabel(target.platform)}`} disabled={busy} onClick={() => void run(async () => {
              await requestJson(`/api/v1/management/targets/${encodeURIComponent(target.id)}`, { method: "DELETE" });
              store.updateBoard(current => ({ ...current, targets: current.targets.filter(item => item.id !== target.id) }));
            }, "平台已删除。", ["删除适配平台？", `删除 ${project.name} 的 ${platformLabel(target.platform)} 配置？历史任务仍然保留。`, "确认删除"])}><svg viewBox="0 0 16 16" fill="none" stroke="currentColor"><path d="m4 4 8 8M12 4l-8 8" /></svg></button>
          </div>)}
          {!project.targets.length && <p className="target-empty">暂无适配平台，点击右上角添加。</p>}
        </div>
      </section>)}
      {!board.projects.length && <div className="settings-empty"><strong>尚未配置项目平台</strong><span>点击右上角「新增平台」，添加项目与适配平台</span></div>}
      {Boolean(board.projects.length) && !visibleProjects.length && <div className="settings-empty"><strong>此业务暂无项目</strong><span>点击右上角「新增平台」，添加该业务下的项目</span></div>}
    </div>
    {active && adding && <PlatformDialog projects={board.projects} initialBusiness={business || "app"} project={board.projects.find(project => project.id === adding.projectId)} busy={busy} onClose={() => setAdding(undefined)} onSave={(name, platform, newProjectBusiness) => run(async current => {
      if (platform) { await saveTargets(appendTarget(current, name, platform, adding.projectId), newProjectBusiness); return; }
      const saved = await requestJson<DeliveryProject>("/api/v1/management/projects", { method: "POST", body: JSON.stringify({ name: name.trim(), owner: "未设置", business: newProjectBusiness, targets: [] }) });
      store.updateBoard(value => ({ ...value, projects: [...value.projects, saved] }));
    }, platform ? "项目平台已新增。" : "项目已新增。") } />}
    {active && open && logoProject && <ProjectLogoDialog project={logoProject} busy={busy} notify={notify} onClose={() => setLogoId("")} onSave={logoDataUrl => run(() => patchProject(logoProject.id, { logoDataUrl }), "项目图标已更新。")} />}
    {active && open && personalizationProject && <Suspense fallback={null}><ProjectPersonalizationDialog key={personalizationProject.id} project={personalizationProject} projects={board.projects} busy={busy} onClose={() => setPersonalizationId("")} onSave={patch => run(() => patchProject(personalizationProject.id, patch), "个性配置已保存。")} /></Suspense>}
    {active && open && scopeProject && <RegressionScopeDialog key={scopeProject.id} project={scopeProject} busy={busy} onClose={() => setScopeId("")} onSave={content => run(async () => {
      const saved = await requestJson<DeliveryProject>(`/api/v1/management/projects/${encodeURIComponent(scopeProject.id)}/regression-scope`, { method: "PATCH", body: JSON.stringify({ content }) });
      store.updateBoard(current => ({ ...current, projects: current.projects.map(project => project.id === saved.id ? saved : project) }));
    }, "通用回归范围已保存，将用于新生成的报告。")} />}
  </>}</SettingsSection>;
}
