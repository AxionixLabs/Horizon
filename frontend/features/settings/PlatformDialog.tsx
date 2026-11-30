import { useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { DeliveryProject } from "../../../src/release-testing/types.js";
import { PLATFORM_DEFINITIONS, TARGET_KIND_LABELS, type TargetPlatformId } from "../../../src/release-testing/catalog.js";
import { Dialog } from "../../shared/Dialog.js";
import { Select } from "../../shared/Select.js";
import { PlatformIcon } from "../../shared/BrandIcon.js";
import { PROJECT_BUSINESSES, BUSINESS_MODULE_PLANETS, MAX_SYSTEM_PLANETS, projectCapacityError, type ProjectBusiness } from "../../../src/release-testing/project-business.js";

export function CloseButton({ onClick, disabled }: { onClick: () => void; disabled?: boolean }) {
  return <button type="button" className="target-add-close" aria-label="关闭" disabled={disabled} onClick={onClick}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="m6 6 12 12M18 6 6 18" /></svg></button>;
}

export function PlatformDialog({ project, projects, initialBusiness = "app", busy, onClose, onSave }: { project?: DeliveryProject; projects: DeliveryProject[]; initialBusiness?: ProjectBusiness; busy: boolean; onClose: () => void; onSave: (name: string, platform: TargetPlatformId | "", business: ProjectBusiness) => Promise<boolean> }) {
  const [name, setName] = useState(project?.name ?? ""), [platform, setPlatform] = useState<TargetPlatformId | "">("");
  const [business, setBusiness] = useState<ProjectBusiness>(initialBusiness);
  const existing = project ?? projects.find(item => item.name.toLocaleLowerCase() === name.trim().toLocaleLowerCase());
  const selectedBusiness = existing?.business ?? business;
  const capacityError = existing ? undefined : projectCapacityError(projects, business);
  const occupied = projects.filter(item => item.business === selectedBusiness).length + BUSINESS_MODULE_PLANETS[selectedBusiness];
  const canSave = !busy && !capacityError && Boolean(name.trim()) && !(existing && !platform);
  const input = useRef<HTMLInputElement>(null);
  const close = () => { if (!busy) onClose(); };
  return createPortal(<Dialog id="target-add-modal" titleId="target-add-title" className="target-add-dialog" backdropClassName="target-add-backdrop" initialFocus={input} onClose={close}>
    <header className="target-add-head"><div><p className="eyebrow">适配范围</p><h2 id="target-add-title">新增项目平台</h2></div><CloseButton onClick={close} disabled={busy} /></header>
    <form id="target-add-form" className="target-add-form" onSubmit={event => { event.preventDefault(); if (canSave) void onSave(name, platform, existing?.business ?? business).then(saved => { if (saved) onClose(); }); }}>
      <div className="target-add-fields"><label htmlFor="target-add-project">项目名称<input ref={input} id="target-add-project" value={name} maxLength={120} required disabled={busy || Boolean(project)} placeholder="例如：Neewer Studio" autoComplete="off" onChange={event => setName(event.target.value)} /></label>
      <Select id="target-add-business" label="所属业务" value={selectedBusiness} disabled={busy || Boolean(existing)} onChange={value => setBusiness(value as ProjectBusiness)} options={PROJECT_BUSINESSES.map(item => ({ value: item.id, label: item.label, disabled: !existing && Boolean(projectCapacityError(projects, item.id)), description: projectCapacityError(projects, item.id) ? "星系已满" : undefined }))} />
      <Select id="target-add-platform" label="平台（可选）" placeholder="不绑定平台" value={platform} disabled={busy} onChange={value => setPlatform(value as TargetPlatformId | "")} options={[{ value: "", label: "不绑定平台" }, ...PLATFORM_DEFINITIONS.map(item => ({ value: item.id, label: item.label, description: item.kind === "browser" ? TARGET_KIND_LABELS[item.kind] : undefined, icon: <PlatformIcon platform={item.id} /> }))]} />
      </div><p className="target-add-capacity" role="status">{capacityError ?? `星系行星 ${occupied} / ${MAX_SYSTEM_PLANETS}`}</p><footer className="target-add-actions"><button id="target-add-cancel" type="button" className="btn" disabled={busy} onClick={close}>取消</button><button id="target-add-submit" type="submit" className="btn primary" disabled={!canSave} aria-busy={busy}>{existing ? "新增平台" : "新增项目"}</button></footer>
    </form>
  </Dialog>, document.body);
}
