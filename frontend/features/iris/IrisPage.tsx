import { useEffect, useRef, useState } from "react";
import type { DeliveryProject } from "../../../src/release-testing/types.js";
import { download, exportSettings, importSettings, initial, readScene, restoreSettings, validate, type Config } from "./model.js";
import { Releases } from "./Releases.js";
import { Submission } from "./Submission.js";
import "./iris.css";

const tabs = ["AI 一键提单", "主题管理", "更新包管理", "程序配置"];
type Patch = (change: Partial<Config>) => void;

function Themes({ c, patch }: { c: Config; patch: Patch }) {
  const file = useRef<HTMLInputElement>(null);
  const [error, setError] = useState("");
  async function add(source: File) {
    try {
      if (source.size > 65536) throw Error();
      const scene = readScene(JSON.parse(await source.text()));
      const old = c.scenes.find(t => t.id === scene.id);
      if (old && !confirm("替换同名 ID 的主题信息？")) return;
      patch({ scenes: [{ ...scene, enabled: old?.enabled ?? true }, ...c.scenes.filter(t => t !== old)] });
      setError("");
    } catch { setError("无法读取主题，请选择有效的 Iris v5 theme.json（最大 64 KiB）。"); }
  }
  return <>
    <div className="ir-row"><h2>主题目录</h2>
      <button className="platform-button" onClick={() => download("themes.json", c.scenes)}>导出目录</button>
      <input type="file" accept=".json" hidden ref={file} onChange={e => {
        const source = e.target.files?.[0]; if (source) void add(source); e.target.value = "";
      }} />
      <button className="platform-button" onClick={() => file.current?.click()}>导入 theme.json</button>
    </div>
    <p>仅维护主题名称、版本和启用状态。客户端需另行安装主题资源。停用或删除默认主题前，请先切换默认选择。</p>
    {error && <p role="alert">{error}</p>}
    <div className="ir-grid">
      <label>明暗模式<select value={c.theme} onChange={e => patch({ theme: e.target.value })}><option value="dark">深色</option><option value="light">浅色</option></select></label>
      <label>默认主题<select value={c.scene_theme} onChange={e => patch({ scene_theme: e.target.value })}>
        <option value="none">无场景</option>{c.scenes.filter(t => t.enabled).map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
      </select></label>
    </div>
    {c.scenes.map(t => <article className="ir-row" key={t.id}>
      <strong>{t.name}</strong><span>{t.id} · v{t.version}</span>{t.id === c.scene_theme && <b>默认</b>}
      <label className="ir-check"><input type="checkbox" checked={t.enabled} disabled={t.id === c.scene_theme}
        onChange={() => patch({ scenes: c.scenes.map(s => s === t ? { ...t, enabled: !t.enabled } : s) })} />启用</label>
      <button className="platform-button" disabled={t.id === c.scene_theme} onClick={() => {
        if (confirm("从目录移除“" + t.name + "”？")) patch({ scenes: c.scenes.filter(s => s !== t) });
      }}>移除</button>
    </article>)}
  </>;
}

function Program({ c, patch }: { c: Config; patch: Patch }) {
  return <>
    <h2>启动与采集</h2>
    <div className="ir-grid">
      <label>启动工具<select value={c.default_start_tab} onChange={e => patch({ default_start_tab: e.target.value })}>
        <option value="device">手机工具</option><option value="pc-desktop">桌面工具</option>
      </select></label>
      <label>剪贴板历史条数（10–500）<input type="number" min={10} max={500} value={c.clipboard_history_limit || ""}
        onChange={e => patch({ clipboard_history_limit: Number(e.target.value) })} /></label>
      <label className="ir-check"><input type="checkbox" checked={c.startup_enabled} onChange={e => patch({ startup_enabled: e.target.checked })} />开机自启</label>
      <label className="ir-check"><input type="checkbox" checked={c.separate_screen_mode} onChange={e => patch({ separate_screen_mode: e.target.checked })} />独立投屏窗口</label>
    </div>
    <label>截图保存目录<input placeholder="留空使用客户端默认目录" value={c.screenshot_output_dir} onChange={e => patch({ screenshot_output_dir: e.target.value })} /></label>
  </>;
}

function load(key: string): Config {
  const raw = localStorage.getItem(key);
  return raw ? restoreSettings(JSON.parse(raw)) : initial;
}

export default function IrisPage({ account, projects }: { account: string; projects?: readonly DeliveryProject[] }) {
  const key = "horizon:iris:v1:" + account;
  const [tab, setTab] = useState(0);
  const [saved, setSaved] = useState(() => load(key));
  const [c, set] = useState(saved);
  const [message, report] = useState("");
  const configFile = useRef<HTMLInputElement>(null);
  async function importFile(file: File) {
    try {
      if (file.size > 2097152) throw Error("配置文件不能超过 2 MiB。");
      const next = importSettings(c, JSON.parse(await file.text()));
      if (!confirm("将文件中可管理的字段合并到当前草稿？保存前可撤销。")) return;
      set(next);
      report("已导入草稿，请检查后保存。");
    } catch (e) {
      report(e instanceof SyntaxError || !(e instanceof Error) ? "无法读取配置文件。" : e.message);
    }
  }
  const dirty = c !== saved;
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = true; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);
  function patch(change: Partial<Config>) { set(prev => ({ ...prev, ...change })); report(""); }
  function commit(exportFile: boolean) {
    try {
      validate(c);
      if (exportFile) {
        download("iris-config.patch.json", exportSettings(c));
        report("已导出当前配置字段，请与客户端原配置合并。");
      } else {
        if (JSON.stringify(load(key)) !== JSON.stringify(saved)) throw Error("其他窗口已修改配置，请刷新后重新编辑。");
        localStorage.setItem(key, JSON.stringify(c));
        setSaved(c); report("配置已保存到本机。");
      }
    } catch (e) { report(e instanceof DOMException ? "请检查浏览器存储权限和剩余空间。" : String(e).replace(/^Error: /, "")); }
  }
  return <section className="iris-config">
    <div className="ir-row"><h1>Iris 配置</h1><b>仅本地</b></div>
    <p>数据保存在当前浏览器，按账号区分。初始值为示例，保存不会修改客户端或发布到内网。</p>
    <nav aria-label="Iris 配置分类">{tabs.map((title, i) => <button key={title} aria-pressed={tab === i} onClick={() => { setTab(i); report(""); }}>{title}</button>)}</nav>
    <div className="ir-card">
      {tab === 0 && <Submission config={c} projects={projects} patch={patch} />}
      {tab === 1 && <Themes c={c} patch={patch} />}
      <div hidden={tab !== 2}><Releases account={account} /></div>
      {tab === 3 && <Program c={c} patch={patch} />}
    </div>
    {tab !== 2 && <footer className="ir-row">
      <span role="status">{message || (dirty ? "有未保存的修改" : "接口密钥通过 .env 单独配置")}</span>
      <button className="platform-button" disabled={!dirty} onClick={() => { set(saved); report(""); }}>撤销修改</button>
      <input hidden type="file" accept=".json" ref={configFile} onChange={e => {
        const file = e.target.files?.[0]; if (file) void importFile(file); e.target.value = "";
      }} />
      <button className="platform-button" onClick={() => configFile.current?.click()}>导入配置</button>
      <button className="platform-button" onClick={() => commit(true)}>导出配置</button>
      <button className="platform-primary" disabled={!dirty} onClick={() => commit(false)}>保存配置</button>
    </footer>}
  </section>;
}
