import { useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { DeliveryProject } from "../../../src/release-testing/types.js";
import { PROJECT_BUSINESSES, projectCapacityError, type ProjectBusiness } from "../../../src/release-testing/project-business.js";
import { createProjectPlanet, moveProjectPlanet, validateProjectPlanet, type PlanetRgb, type ProjectPlanetConfiguration, type ProjectPlanetRing } from "../../../src/release-testing/project-planet.js";
import { Dialog } from "../../shared/Dialog.js";
import { Select } from "../../shared/Select.js";
import { CloseButton } from "./PlatformDialog.js";
import { ProjectPersonalizationPreview } from "./ProjectPersonalizationPreview.js";
import "./project-personalization.css";
import "../testing/task-save-attention.css";

const toHex = (rgb: PlanetRgb) => "#" + rgb.map(value => value.toString(16).padStart(2, "0")).join("");
const toRgb = (hex: string): PlanetRgb => [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
const degrees = (value: number) => Math.round(value * 180 / Math.PI * 10) / 10;
const radians = (value: number) => value * Math.PI / 180;

function NumberField({ label, value, min, max, step = 1, unit, onChange }: { label: string; value: number; min: number; max: number; step?: number; unit?: string; onChange: (value: number) => void }) {
  return <label className="personalization-field"><span>{label}</span><span className="personalization-number"><input type="number" aria-label={label} value={Number.isFinite(value) ? Math.round(value * 10000) / 10000 : ""} min={min} max={max} step={step === 1 ? 1 : "any"} required onChange={event => onChange(event.currentTarget.valueAsNumber)} />{unit && <span>{unit}</span>}</span></label>;
}
function ColorField({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  return <label className="personalization-field"><span>{label}</span><span className="personalization-color"><input type="color" aria-label={label} value={value} onChange={event => onChange(event.target.value)} /><output>{value.toUpperCase()}</output></span></label>;
}

export function ProjectPersonalizationDialog({ project, projects, busy, onClose, onSave }: {
  project: DeliveryProject; projects: DeliveryProject[]; busy: boolean; onClose: () => void;
  onSave: (patch: { business: ProjectBusiness; planet: ProjectPlanetConfiguration; expectedUpdatedAt: string }) => Promise<boolean>;
}) {
  const initial = useRef({ planet: project.planet ?? createProjectPlanet(project.id, project.business, projects), business: project.business, updatedAt: project.updatedAt });
  const [draft, setDraft] = useState(initial.current.planet), [business, setBusiness] = useState(initial.current.business);
  const [tab, setTab] = useState("layout"), [ringDraft, setRingDraft] = useState<ProjectPlanetRing>(initial.current.planet.ring ?? { key: `${project.id}:ring`, style: "ice", tilt: -.6, flatten: .5, color: initial.current.planet.appearance.atmosphere, seed: initial.current.planet.seed });
  const [error, setError] = useState("");
  const dirty = business !== initial.current.business || JSON.stringify(draft) !== JSON.stringify(initial.current.planet);
  const change = (patch: Partial<ProjectPlanetConfiguration>) => { setDraft(value => ({ ...value, ...patch })); setError(""); };
  const changeRing = (patch: Partial<ProjectPlanetRing>) => { const ring = { ...ringDraft, ...patch }; setRingDraft(ring); change({ ring }); };
  const close = () => { if (!busy) onClose(); };
  const save = async () => {
    if (busy || !dirty) return;
    try {
      const capacity = business !== project.business ? projectCapacityError(projects, business) : undefined;
      if (capacity) { setError(capacity); return; }
      const planet = validateProjectPlanet(draft, project.id, business, projects);
      if (await onSave({ business, planet, expectedUpdatedAt: initial.current.updatedAt })) onClose();
    } catch (error) { setError(error instanceof Error ? error.message : "配置未能保存"); }
  };
  const safe = (value: number, min: number, max: number) => Number.isFinite(value) ? Math.max(min, Math.min(max, value)) : min;
  const preview = { ...draft, size: safe(draft.size, 6, 36), orbitRadius: safe(draft.orbitRadius, .5, 4), orbitAngle: safe(draft.orbitAngle, 0, Math.PI * 2),
    appearance: { ...draft.appearance, rim: safe(draft.appearance.rim, 0, 1) }, ring: draft.ring ? { ...draft.ring, tilt: safe(draft.ring.tilt, -Math.PI, Math.PI), flatten: safe(draft.ring.flatten, .2, 1) } : null };
  return createPortal(<Dialog id="project-personalization-modal" titleId="project-personalization-title" className="project-personalization-dialog" backdropClassName="target-add-backdrop" onClose={close}>
    <header className="target-add-head"><h2 id="project-personalization-title">个性配置</h2><CloseButton onClick={close} disabled={busy} /></header>
    <form className="personalization-form" onSubmit={event => { event.preventDefault(); void save(); }}>
      <div className="personalization-body">
        <aside className="personalization-aside"><ProjectPersonalizationPreview config={preview} logo={tab === "appearance" ? undefined : project.logoDataUrl} /><strong title={project.name}>{project.name}</strong><span>{tab === "appearance" ? "球体外观示意" : "配置预览"}</span></aside>
        <div className="personalization-editor">
          <div className="personalization-tabs" role="tablist" aria-label="个性配置内容" onKeyDown={event => {
            if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
            event.preventDefault(); const tabs = ["layout", "appearance", "ring"], index = tabs.indexOf(tab);
            const next = event.key === "Home" ? 0 : event.key === "End" ? 2 : (index + (event.key === "ArrowRight" ? 1 : 2)) % 3;
            setTab(tabs[next]!); event.currentTarget.querySelectorAll<HTMLButtonElement>("button")[next]?.focus();
          }}>{[{ id: "layout", label: "布局" }, { id: "appearance", label: "外观" }, { id: "ring", label: "星环" }].map(item => <button key={item.id} id={`personalization-tab-${item.id}`} type="button" role="tab" tabIndex={tab === item.id ? 0 : -1} aria-selected={tab === item.id} aria-controls={`personalization-panel-${item.id}`} onClick={() => setTab(item.id)}>{item.label}</button>)}</div>
          <fieldset disabled={busy} className="personalization-fields" role="tabpanel" id={`personalization-panel-${tab}`} aria-labelledby={`personalization-tab-${tab}`}>
            {tab === "layout" && <>
              <div className="personalization-wide"><Select id="personalization-business" label="所属星系" value={business} disabled={busy} options={PROJECT_BUSINESSES.map(item => ({ value: item.id, label: item.label, disabled: item.id !== project.business && Boolean(projectCapacityError(projects, item.id)) }))} onChange={value => { const next = value as ProjectBusiness; change(moveProjectPlanet({ id: project.id, business, planet: draft }, next, projects)); setBusiness(next); }} /></div>
              <NumberField label="星体大小" value={draft.size} min={6} max={36} step={.1} onChange={size => change({ size })} />
              <NumberField label="轨道距离" value={draft.orbitRadius} min={.5} max={4} step={.01} onChange={orbitRadius => change({ orbitRadius })} />
              <NumberField label="初始方位" value={degrees(draft.orbitAngle)} min={0} max={360} step={.1} unit="°" onChange={value => change({ orbitAngle: radians(value) })} />
              <NumberField label="自转周期" value={draft.spinPeriod} min={20} max={600} step={1} unit="秒" onChange={spinPeriod => change({ spinPeriod })} />
              <div className="personalization-wide personalization-hint"><button type="button" onClick={() => change({ orbitRadius: createProjectPlanet(project.id, business, projects).orbitRadius })}>自动分配空闲轨道</button><span>公转速度随轨道距离自动计算</span></div>
            </>}
            {tab === "appearance" && <>
              <ColorField label="星体颜色" value={draft.color} onChange={color => change({ color })} />
              <ColorField label="大气颜色" value={toHex(draft.appearance.atmosphere)} onChange={value => change({ appearance: { ...draft.appearance, atmosphere: toRgb(value) } })} />
              <NumberField label="大气强度" value={draft.appearance.rim} min={0} max={1} step={.05} onChange={rim => change({ appearance: { ...draft.appearance, rim } })} />
              <NumberField label="表面纹理" value={draft.texture + 1} min={1} max={20} onChange={value => change({ texture: value - 1 })} />
              <ColorField label="亮部颜色" value={draft.appearance.light} onChange={light => change({ appearance: { ...draft.appearance, light } })} />
              <ColorField label="暗部颜色" value={draft.appearance.dark} onChange={dark => change({ appearance: { ...draft.appearance, dark } })} />
              <div className="personalization-wide"><Select id="personalization-material" label="表面材质" disabled={busy} value={draft.appearance.material} onChange={value => change({ appearance: { ...draft.appearance, material: value as ProjectPlanetConfiguration["appearance"]["material"] } })} options={(["frost", "ocean", "basalt", "metal", "copper", "opal", "ivory"] as const).map((value, index) => ({ value, label: ["冰霜", "海洋", "玄武岩", "金属", "铜岩", "欧泊", "象牙"][index]! }))} /></div>
              <p className="personalization-wide personalization-hint">无 Logo 时显示球体外观，已有 Logo 保持原色。</p>
            </>}
            {tab === "ring" && <>
              <div className="personalization-wide"><Select id="personalization-ring" label="星环样式" value={draft.ring?.style ?? "none"} disabled={busy} onChange={value => value === "none" ? change({ ring: null }) : changeRing({ style: value as ProjectPlanetRing["style"] })} options={[{ value: "none", label: "无星环" }, ...(["ice", "dust", "rubble", "double", "silk"] as const).map((value, index) => ({ value, label: ["冰晶", "尘埃", "碎石", "双环", "薄纱"][index]! }))]} /></div>
              <div className="personalization-ring-fields" aria-disabled={!draft.ring}><fieldset disabled={!draft.ring || busy}>
                <NumberField label="星环倾角" value={degrees(ringDraft.tilt)} min={-180} max={180} step={.1} unit="°" onChange={value => changeRing({ tilt: radians(value) })} />
                <NumberField label="星环宽高比" value={ringDraft.flatten} min={.2} max={1} step={.05} onChange={flatten => changeRing({ flatten })} />
                <ColorField label="星环颜色" value={toHex(ringDraft.color)} onChange={value => changeRing({ color: toRgb(value) })} />
              </fieldset></div>
            </>}
          </fieldset>
        </div>
      </div>
      <div className="personalization-message" role="status" data-error={Boolean(error)}>{error}</div>
      <footer className="target-add-actions"><button type="button" className="btn" disabled={busy} onClick={close}>取消</button><button type="submit" className={`btn primary${dirty ? " save-needs-attention" : ""}`} disabled={busy || !dirty} aria-busy={busy} title={dirty ? "有未保存的修改" : "保存"}>保存</button></footer>
    </form>
  </Dialog>, document.body);
}
