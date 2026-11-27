import type { CompatibilitySystem, SoftwareTarget } from "../../../src/release-testing/types.js";
import { platformLabel } from "../../../src/release-testing/catalog.js";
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
  return <section className="detail-compatibility" aria-label="兼容矩阵" data-compatibility-target={target.id}>
    <div className="detail-compatibility-head">
      <div><h3>兼容矩阵</h3><small>默认全选当前平台可用版本，可取消无需验证的系统</small></div>
      <span>{selectedIds.size} 项已选</span>
    </div>
    <div className="detail-compatibility-platform" data-compatibility-platform={target.id}>
      <span>当前平台</span><strong>{platformLabel(target.platform)}</strong><small>下方配置兼容系统版本</small>
    </div>
    <div className="detail-compatibility-groups">
      {orderedCompatibilityMatrix(systems).map(system => <div className="detail-compatibility-group" key={system.id}>
        <div className="detail-compatibility-system"><strong>{system.label}</strong><small>{system.versions.filter(version => version.enabled).length} 个可用版本</small></div>
        <div className="detail-compatibility-options">
          {system.versions.map(version => {
            const selected = selectedIds.has(version.id);
            const asset = compatibilityVersionIconUrl(system.id, version.label);
            return <label className={`detail-compatibility-option${selected ? " is-selected" : ""}${version.enabled ? "" : " is-disabled"}`} key={version.id} title={`${system.label} ${version.label}`}>
              <input type="checkbox" data-version={version.id} checked={selected} disabled={disabled || !version.enabled} onChange={() => onToggle(version.id)} />
              <span className="detail-compatibility-logo">{asset ? <img src={asset} alt="" aria-hidden="true" /> : <span aria-hidden="true">{version.label}</span>}</span>
              <span>{version.label}</span>
            </label>;
          })}
        </div>
      </div>)}
    </div>
  </section>;
}
