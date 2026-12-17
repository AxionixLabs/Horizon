import { useEffect, useState } from "react";
import type { DeliveryProject } from "../../../src/release-testing/types.js";
import { initial, restoreSettings, validate, type Config } from "./model.js";
import { Themes } from "./Themes.js";
import { Releases } from "./Releases.js";
import { Submission } from "./Submission.js";
import "./iris.css";

const tabs = ["AI 一键提单", "主题管理", "更新包管理", "程序配置"];

function load(key: string): Config {
  const raw = localStorage.getItem(key);
  return raw ? restoreSettings(JSON.parse(raw)) : initial;
}

export default function IrisPage({ account, projects }: { account: string; projects?: readonly DeliveryProject[] }) {
  const key = "horizon:iris:v1:" + account;
  const [tab, setTab] = useState(0);
  const [themesVisited, visitThemes] = useState(false);
  const [saved, setSaved] = useState(() => load(key));
  const [c, set] = useState(saved);
  const [message, report] = useState("");
  const dirty = c !== saved;
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = true; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);
  function patch(change: Partial<Config>) { set(prev => ({ ...prev, ...change })); report(""); }
  function commit() {
    try {
      validate(c);
      if (JSON.stringify(load(key)) !== JSON.stringify(saved)) throw Error("其他窗口已修改配置，请刷新后重新编辑。");
      localStorage.setItem(key, JSON.stringify(c));
      setSaved(c); report("配置已保存到本机。");
    } catch (e) { report(e instanceof DOMException ? "请检查浏览器存储权限和剩余空间。" : String(e).replace(/^Error: /, "")); }
  }
  return <section className="iris-config">
    <div className="ir-row"><h1>Iris 配置</h1></div>
    <nav aria-label="Iris 配置分类">{tabs.map((title, i) => <button key={title} aria-pressed={tab === i} onClick={() => { if (i === 1) visitThemes(true); setTab(i); report(""); }}>{title}</button>)}</nav>
    <div className="ir-card">
      {tab === 0 && <Submission config={c} projects={projects} patch={patch} />}
      {themesVisited && <div hidden={tab !== 1}><Themes /></div>}
      {tab === 2 && <Releases />}
      {tab === 3 && <div className="ir-empty">开发中</div>}
    </div>
    {tab === 0 && <footer className="ir-row">
      <span role="status">{message || (dirty ? "有未保存的修改" : "配置按账号保存在当前浏览器")}</span>
      <button className="platform-primary" disabled={!dirty} onClick={commit}>保存配置</button>
    </footer>}
  </section>;
}
