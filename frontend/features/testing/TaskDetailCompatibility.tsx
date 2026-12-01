import type { CompatibilitySystem, SoftwareTarget } from "../../../src/release-testing/types.js";
import { orderedCompatibilityMatrix } from "../../../src/release-testing/compatibility.js";
import { compatibilityVersionIconUrl } from "../../shared/compatibility-assets.js";

export function DetailCompatibility({ systems, target, selectedIds, disabled, onToggle }: {
  systems: CompatibilitySystem[];
  target?: SoftwareTarget;
  selectedIds: Set<string>;
  disabled: boolean;
  onToggle: (versionId: string) => void;
}) {
  if (!systems.length || !target) return null;
  return <section className="detail-compatibility" aria-label="兼容矩阵" data-compatibility-target={target.id} data-compatibility-platform={target.id}>
    <div className="detail-compatibility-head">
      <h3>兼容矩阵</h3>
      <span>{selectedIds.size} 项已选</span>
    </div>
    <div className="detail-compatibility-groups">
      {orderedCompatibilityMatrix(systems).map(system => <div className={`detail-compatibility-options${system.id === "browser" ? " is-browser" : ""}`} role="group" aria-label={system.label} key={system.id}>
        {system.versions.map(version => {
          const selected = selectedIds.has(version.id);
          const asset = compatibilityVersionIconUrl(system.id, version.label);
          return <label className={`detail-compatibility-option${selected ? " is-selected" : ""}${disabled || !version.enabled ? " is-disabled" : ""}`} key={version.id} title={`${system.label} ${version.label}`}>
            <input aria-label={`${system.label} ${version.label}`} type="checkbox" data-version={version.id} checked={selected} disabled={disabled || !version.enabled} onChange={() => onToggle(version.id)} />
            <span className="detail-compatibility-logo">{asset ? <img src={asset} alt="" aria-hidden="true" /> : <span aria-hidden="true">{version.label}</span>}</span>
            {system.id === "browser" && <span className="detail-compatibility-label">{version.label}</span>}
          </label>;
        })}
      </div>)}
    </div>
  </section>;
}
