import { Component, lazy, Suspense, useEffect, useState, type ReactNode } from "react";
import type { WorkflowBoard } from "../../src/release-testing/types.js";
import securityIcon from "../assets/security.png";
import neewerLogo from "../assets/neewer.png";
import { HomePage } from "../features/home/HomePage.js";
const LegacyWorkbench = lazy(() => import("../features/testing/LegacyWorkbench.js").then(module => ({ default: module.LegacyWorkbench })));
import { loadBoard } from "../shared/api.js";
import { Icon } from "../shared/Icon.js";
import { modules, resolvePage } from "./modules.js";
import { ThemePicker } from "./ThemePicker.js";

class PageBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() { return this.state.failed ? <div className="platform-error" role="alert"><h1>页面未能正常载入</h1><p>请刷新页面后重试。</p><button className="platform-button" onClick={() => location.reload()}>重新载入</button></div> : this.props.children; }
}

export function App() {
  const [page, setPage] = useState(() => resolvePage(location));
  const [collapsed, setCollapsed] = useState(true);
  const [workbenchStarted, setWorkbenchStarted] = useState(() => resolvePage(location) !== "home");
  const [board, setBoard] = useState<WorkflowBoard>();
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const change = () => { const next = resolvePage(location); setPage(next); if (next !== "home") setWorkbenchStarted(true); };
    window.addEventListener("hashchange", change);
    return () => window.removeEventListener("hashchange", change);
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    let disposed = false;
    setError("");
    loadBoard(controller.signal).then(value => { if (!disposed) setBoard(value); }).catch(() => { if (!disposed) setError("数据暂时无法加载，请检查连接后重试"); }).finally(() => clearTimeout(timer));
    return () => { disposed = true; clearTimeout(timer); controller.abort(); };
  }, [revision]);
  useEffect(() => {
    document.title = `${modules.find(module => module.page === page)?.title} · RelayHub`;
  }, [page]);
  useEffect(() => {
    const sync = (event: Event) => { setBoard((event as CustomEvent<WorkflowBoard>).detail); };
    window.addEventListener("relayhub:board-updated", sync);
    return () => window.removeEventListener("relayhub:board-updated", sync);
  }, []);
  const current = modules.find(module => module.page === page)!;
  return <PageBoundary><div id="app-shell" className={`platform-shell ${collapsed ? "is-collapsed" : ""}`} data-view={page}>
    <a className="platform-skip" href="#platform-content" onClick={event => { event.preventDefault(); document.getElementById("platform-content")?.focus(); }}>跳转到内容</a>
    <aside className="platform-sidebar" aria-label="平台导航">
      <a className="platform-brand" href="#home" aria-label="RelayHub 平台总览"><img src={securityIcon} alt="" /><div><strong>RelayHub</strong><span>数据与设置中心</span></div></a>
      <div className="platform-sidebar-context"><img src={neewerLogo} alt="NEEWER" /><span>工程协作空间</span></div>
      <button className="platform-sidebar-toggle" type="button" aria-label={collapsed ? "展开侧边栏" : "折叠侧边栏"} aria-expanded={!collapsed} onClick={() => setCollapsed(!collapsed)}><Icon name="chevron" /></button>
      <nav aria-label="主导航">{(["工作台", "数据与配置"] as const).map(group => <div className="platform-nav-group" key={group}><p>{group}</p>{modules.filter(module => module.group === group).map(module => <a key={module.id} href={module.href} aria-label={module.title} title={collapsed ? module.title : undefined} aria-current={module.page === page ? "page" : undefined}><Icon name={module.icon} /><span>{module.title}</span></a>)}</div>)}</nav>
      <div className="platform-sidebar-foot"><span className="platform-connection-dot" /><span>统一工作空间</span></div>
    </aside>
    <main className="platform-main" id="platform-content" tabIndex={-1}>
      <header className="platform-topbar"><div className="platform-breadcrumb"><span>RelayHub</span><span aria-hidden="true">/</span><strong>{current.title}</strong></div><div className="platform-toolbar"><ThemePicker /><div className="platform-task-actions" hidden={page === "home" || !board}><button className="btn" id="refresh">刷新</button><button className="btn primary" id="new-candidate">新建任务</button></div></div></header>
      {error && <div className="platform-error" role="alert"><h1>暂时无法读取工作空间</h1><p>{error}</p><button className="platform-button" onClick={() => setRevision(value => value + 1)}>重试</button></div>}
      {!board && !error && <div className="platform-loading" role="status">正在读取业务数据…</div>}
      {board && <><div hidden={page !== "home"}><HomePage board={board} /></div>{workbenchStarted && <Suspense fallback={<div className="platform-loading" role="status">正在载入业务视图…</div>}><LegacyWorkbench board={board} view={page} /></Suspense>}</>}
    </main>
  </div></PageBoundary>;
}
