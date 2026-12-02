import { useMemo, useState } from "react";
import type { CompatibilitySystem, CompatibilityVersion, WorkflowBoard } from "../../../src/release-testing/types.js";
import { orderedCompatibilityMatrix } from "../../../src/release-testing/compatibility.js";
import { platformLabel } from "../../../src/release-testing/catalog.js";
import { requestJson } from "../../shared/api.js";
import { useFeedback } from "../../shared/FeedbackProvider.js";
import { PlatformIcon } from "../../shared/BrandIcon.js";
import { compatibilityVersionIconUrl } from "../../shared/compatibility-assets.js";
import type { BoardStore } from "../testing/board-store.js";
import { SettingsSection } from "./SettingsSection.js";
import "./compatibility-settings.css";

const categoryLabels: Record<CompatibilitySystem["category"], string> = { mobile: "移动端", tablet: "平板端", desktop: "桌面端", browser: "浏览器" };
const categoryOrder: CompatibilitySystem["category"][] = ["mobile", "tablet", "desktop", "browser"];
function versionAsset(system: CompatibilitySystem, version: CompatibilityVersion) {
  return compatibilityVersionIconUrl(system.id, version.label);
}

function enabledCount(system: CompatibilitySystem) {
  return system.versions.filter(version => version.enabled).length;
}

function SystemLogo({ system }: { system: CompatibilitySystem }) {
  const platform = system.id === "browser" ? "browser" : system.targetPlatforms[0] ?? system.id;
  return <span className="compatibility-system-icon"><PlatformIcon platform={platform} /></span>;
}

export function CompatibilitySettings({ board, store, active }: { board: WorkflowBoard; store: BoardStore; active: boolean }) {
  const { notify } = useFeedback();
  const [busyKey, setBusyKey] = useState<string | undefined>();
  const matrix = useMemo(() => orderedCompatibilityMatrix(board.compatibilityMatrix ?? []), [board.compatibilityMatrix]);
  const grouped = useMemo(() => categoryOrder.map(category => ({
    systems: matrix.filter(system => system.category === category),
    category,
  })).filter(group => group.systems.length), [matrix]);
  const toggle = async (systemId: string, versionId: string | undefined, enabled: boolean) => {
    if (busyKey || !active) return;
    const key = `${systemId}:${versionId ?? "system"}`;
    setBusyKey(key);
    try {
      const saved = await requestJson<CompatibilitySystem[]>("/api/v1/management/compatibility-matrix", { method: "PATCH", body: JSON.stringify({ systemId, ...(versionId ? { versionId } : {}), enabled }) });
      store.updateBoard(current => ({ ...current, compatibilityMatrix: saved }));
      notify(enabled ? "兼容项已启用" : "兼容项已停用");
    } catch (error) { notify(error instanceof Error ? error.message : "兼容项状态保存失败，请重试", true); }
    finally { setBusyKey(current => current === key ? undefined : current); }
  };

  return <SettingsSection id="compatibility" title="兼容矩阵" description="管理测试方案中的系统版本与浏览器范围" className="compatibility-settings">{() => <div className="compatibility-body">
    <div className="compatibility-groups">
      {grouped.map(group => <section className="compatibility-group" key={group.category} aria-labelledby={`compatibility-${group.category}`}>
        <div className="compatibility-group-head"><h3 id={`compatibility-${group.category}`}>{categoryLabels[group.category]}</h3><span>{group.category === "browser" ? `${group.systems.reduce((count, system) => count + system.versions.length, 0)} 个浏览器` : `${group.systems.length} 个系统`}</span></div>
        <div className="compatibility-grid">
          {group.systems.map(system => <article className={`compatibility-card${system.id === "browser" ? " is-browser" : ""}${system.enabled ? "" : " is-disabled"}`} key={system.id} data-compatibility-system={system.id}>
            <header className="compatibility-card-head"><div className="compatibility-system-identity"><SystemLogo system={system} /><div><h4>{system.label}</h4><p>{system.targetPlatforms.map(platformLabel).join(" · ") || "未绑定平台"}</p></div></div><div className="compatibility-card-actions"><button className={`compatibility-toggle${busyKey === `${system.id}:system` ? " is-pending" : ""}`} type="button" aria-label={`${system.enabled ? "停用" : "启用"} ${system.label}`} aria-pressed={system.enabled} aria-busy={busyKey === `${system.id}:system`} disabled={!active || busyKey === `${system.id}:system`} onClick={() => void toggle(system.id, undefined, !system.enabled)}><i aria-hidden="true" />{system.enabled ? "停用" : "启用"}</button>{system.id !== "browser" && <span className="compatibility-official-badge">官方目录</span>}</div></header>
            <div className="compatibility-card-meta"><span>{enabledCount(system)}/{system.versions.length} 个{system.id === "browser" ? "浏览器" : "版本"}启用</span></div>
            <div className="compatibility-versions" aria-label={`${system.label} ${system.id === "browser" ? "选项" : "官方版本"}`}>
              {system.versions.length ? system.versions.map(version => <div className={`compatibility-version${version.enabled && system.enabled ? " is-enabled" : " is-muted"}`} key={version.id} data-compatibility-version={version.label}>
                <span className="compatibility-version-logo">{versionAsset(system, version) ? <img src={versionAsset(system, version)} alt={`${system.label} ${version.label}`} /> : <span aria-label={`${system.label} ${version.label} 官方图标未配置`}>—</span>}</span>
                <button className={`compatibility-version-main${busyKey === `${system.id}:${version.id}` ? " is-pending" : ""}`} type="button" aria-label={`${version.enabled ? "停用" : "启用"} ${system.label} ${version.label}`} aria-pressed={version.enabled} aria-busy={busyKey === `${system.id}:${version.id}`} disabled={!active || !system.enabled || busyKey === `${system.id}:${version.id}`} onClick={() => void toggle(system.id, version.id, !version.enabled)}><span>{version.label}</span><small>{version.enabled ? "停用" : "启用"}</small></button>
              </div>) : <span className="compatibility-empty">暂无兼容项</span>}
            </div>
          </article>)}
        </div>
      </section>)}
    </div>
    {!matrix.length && <div className="settings-empty"><strong>暂无官方兼容系统</strong><span>兼容矩阵暂未提供系统目录</span></div>}
  </div>}</SettingsSection>;
}
