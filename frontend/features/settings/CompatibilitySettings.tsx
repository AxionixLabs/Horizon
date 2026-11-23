import { useMemo, useState } from "react";
import type { CompatibilitySystem, CompatibilityVersion, WorkflowBoard } from "../../../src/release-testing/types.js";
import { requestJson } from "../../shared/api.js";
import { useFeedback } from "../../shared/FeedbackProvider.js";
import { PlatformIcon } from "../../shared/BrandIcon.js";
import type { BoardStore } from "../testing/board-store.js";
import { SettingsSection } from "./SettingsSection.js";
import "./compatibility-settings.css";

const categoryLabels: Record<CompatibilitySystem["category"], string> = { mobile: "移动端", tablet: "平板端", desktop: "桌面端" };
const categoryOrder: CompatibilitySystem["category"][] = ["mobile", "tablet", "desktop"];
const compatibilityAssets = import.meta.glob<string>("../../assets/compatibility/*", { eager: true, query: "?url", import: "default" });

function versionAsset(system: CompatibilitySystem, version: CompatibilityVersion) {
  const slug = version.label.trim().toLocaleLowerCase().replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "") || "version";
  return compatibilityAssets[`../../assets/compatibility/${system.id}-${slug}.png`];
}

function enabledCount(system: CompatibilitySystem) {
  return system.versions.filter(version => version.enabled).length;
}

function SystemLogo({ system }: { system: CompatibilitySystem }) {
  const platform = system.targetPlatforms[0] ?? system.id;
  return <span className="compatibility-system-icon"><PlatformIcon platform={platform} /></span>;
}

export function CompatibilitySettings({ board, store, active }: { board: WorkflowBoard; store: BoardStore; active: boolean }) {
  const { notify } = useFeedback();
  const [busyKey, setBusyKey] = useState<string | undefined>();
  const matrix = board.compatibilityMatrix ?? [];
  const grouped = useMemo(() => categoryOrder.map(category => ({
    systems: matrix.filter(system => system.category === category).sort((a, b) => a.sortOrder - b.sortOrder),
    category,
  })), [matrix]);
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

  return <SettingsSection id="compatibility" title="兼容矩阵" description="官方终端系统版本目录，版本图标与名称固定，不支持自定义修改" className="compatibility-settings">{() => <div className="compatibility-body">
    <div className="compatibility-intro"><div><strong>官方终端系统</strong><span>版本名称和图标来自固定目录；这里只管理系统与版本是否参与平台进度配置。</span></div><span className="compatibility-total">{matrix.length} 个系统 · {matrix.reduce((count, system) => count + system.versions.length, 0)} 个官方版本</span></div>
    <div className="compatibility-groups">
      {grouped.map(group => <section className="compatibility-group" key={group.category} aria-labelledby={`compatibility-${group.category}`}>
        <div className="compatibility-group-head"><h3 id={`compatibility-${group.category}`}>{categoryLabels[group.category]}</h3><span>{group.systems.length} 个系统</span></div>
        <div className="compatibility-grid">
          {group.systems.map(system => <article className={`compatibility-card${system.enabled ? "" : " is-disabled"}`} key={system.id} data-compatibility-system={system.id}>
            <header className="compatibility-card-head"><div className="compatibility-system-identity"><SystemLogo system={system} /><div><h4>{system.label}</h4><p>{system.targetPlatforms.join("、") || "未绑定平台"}</p></div></div><div className="compatibility-card-actions"><button className={`compatibility-toggle${busyKey === `${system.id}:system` ? " is-pending" : ""}`} type="button" aria-label={`${system.enabled ? "停用" : "启用"} ${system.label}`} aria-pressed={system.enabled} aria-busy={busyKey === `${system.id}:system`} disabled={!active || busyKey === `${system.id}:system`} onClick={() => void toggle(system.id, undefined, !system.enabled)}><i aria-hidden="true" />{system.enabled ? "停用" : "启用"}</button><span className="compatibility-official-badge">官方目录</span></div></header>
            <div className="compatibility-card-meta"><span>{enabledCount(system)}/{system.versions.length} 个版本启用</span><span>名称与图标只读</span></div>
            <div className="compatibility-versions" aria-label={`${system.label} 官方版本`}>
              {system.versions.length ? system.versions.map(version => <div className={`compatibility-version${version.enabled && system.enabled ? " is-enabled" : " is-muted"}`} key={version.id} data-compatibility-version={version.label}>
                <span className="compatibility-version-logo">{versionAsset(system, version) ? <img src={versionAsset(system, version)} alt={`${system.label} ${version.label}`} /> : <span aria-label={`${system.label} ${version.label} 官方图标未配置`}>—</span>}</span>
                <button className={`compatibility-version-main${busyKey === `${system.id}:${version.id}` ? " is-pending" : ""}`} type="button" aria-label={`${version.enabled ? "停用" : "启用"} ${system.label} ${version.label}`} aria-pressed={version.enabled} aria-busy={busyKey === `${system.id}:${version.id}`} disabled={!active || !system.enabled || busyKey === `${system.id}:${version.id}`} onClick={() => void toggle(system.id, version.id, !version.enabled)}><span>{version.label}</span><small>{version.enabled ? "停用" : "启用"}</small></button>
              </div>) : <span className="compatibility-empty">暂无官方版本</span>}
            </div>
          </article>)}
        </div>
      </section>)}
    </div>
    {!matrix.length && <div className="settings-empty"><strong>暂无官方兼容系统</strong><span>兼容矩阵暂未提供系统目录</span></div>}
  </div>}</SettingsSection>;
}
