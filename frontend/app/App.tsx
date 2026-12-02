import { Component, lazy, Suspense, useCallback, useEffect, useLayoutEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import securityIcon from "../assets/security.png";
import neewerLogo from "../assets/neewer.png";
import { HomePage } from "../features/home/HomePage.js";
const TestingWorkspace = lazy(() => import("../features/testing/TestingWorkspace.js").then(module => ({ default: module.TestingWorkspace })));
const QaPage = lazy(() => import("../features/reports/QaPage.js").then(module => ({ default: module.QaPage })));
const ReleaseReportPage = lazy(() => import("../features/reports/ReleaseReportPage.js").then(module => ({ default: module.ReleaseReportPage })));
const OvertimePage = lazy(() => import("../features/overtime/OvertimePage.js").then(module => ({ default: module.OvertimePage })));
import { loadPlantsPage, loadAssetsPage, preparedModulePage } from "./module-pages.js";
const PlantsPage = lazy(() => loadPlantsPage().then(module => ({ default: module.PlantsPage })));
const AssetsPage = lazy(() => loadAssetsPage().then(module => ({ default: module.AssetsPage })));
import { createBoardStore } from "../features/testing/board-store.js";
import { useBoardSync } from "../features/testing/use-board-sync.js";
import "./sync-status.css";
import { Icon } from "../shared/Icon.js";
import { modules, resolvePage } from "./modules.js";
import { ThemePicker } from "./ThemePicker.js";
import { FeedbackProvider, useFeedback } from "../shared/FeedbackProvider.js";
import { AuthProvider, AuthGate, PermissionLocked, useAuth } from "./auth.js";
import { ChangePasswordDialog } from "./ChangePasswordDialog.js";
import { AccountMenu } from "./AccountMenu.js";
import { consumeTaskLink, initialTaskLink } from "./task-link.js";
import { ModuleNavigationProvider } from "./ModuleNavigation.js";
import { moduleDestination, visibleModules } from "./module-navigation.js";
import { ReportInboxProvider } from "../features/reports/ReportInboxProvider.js";
import { SignoffInbox } from "../features/reports/SignoffInbox.js";

class PageBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() { return this.state.failed ? <div className="platform-error" role="alert"><h1>页面未能正常载入</h1><p>请刷新页面后重试。</p><button className="platform-button" onClick={() => location.reload()}>重新载入</button></div> : this.props.children; }
}

export function App() {
  return <FeedbackProvider><AuthProvider><AuthGate><PlatformApp /></AuthGate></AuthProvider></FeedbackProvider>;
}

function PlatformApp() {
  const { notify } = useFeedback();
  const auth = useAuth();
  const [linkedTaskId, setLinkedTaskId] = useState(() => initialTaskLink(location, (performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined)?.type));
  const consumeLinkedTask = useCallback(() => setLinkedTaskId(""), []);
  useLayoutEffect(consumeTaskLink, []);
  const [page, setPage] = useState(() => resolvePage(location));
  const [modulePaths, setModulePaths] = useState<Record<string, string>>(() => ({ [resolvePage(location)]: location.hash }));
  const [collapsed, setCollapsed] = useState(false);
  const [visited, setVisited] = useState(() => new Set([resolvePage(location)]));
  const [store] = useState(createBoardStore);
  const [newTaskOpen, setNewTaskOpen] = useState(false);
  const [passwordOpen, setPasswordOpen] = useState(false);
  const { board, error, loading, orderPending } = useSyncExternalStore(store.subscribe, store.getSnapshot);
  const sync = useBoardSync(store, Boolean(auth.user && !auth.loading && auth.permissions.includes("management:read")));
  const syncLabel = { connecting: "连接同步", live: "实时同步", polling: "自动同步", offline: "离线保留", paused: "同步暂停", retrying: "等待重连" }[sync];
  const refresh = async () => {
    if (store.getSnapshot().loading) return;
    try { await store.refresh(); notify("任务列表已刷新。"); }
    catch (error) { notify(error instanceof Error ? error.message : "刷新失败，请重试。", true); }
  };
  useEffect(() => {
    const change = () => { const next = resolvePage(location); setPage(next); setModulePaths(current => current[next] === location.hash ? current : { ...current, [next]: location.hash }); setVisited(current => current.has(next) ? current : new Set([...current, next])); };
    window.addEventListener("hashchange", change);
    return () => window.removeEventListener("hashchange", change);
  }, []);
  // AuthGate remounts this workspace when the account changes. Refreshing the
  // same user's permissions must not clear the active store subscriptions.
  useEffect(() => () => store.dispose(), [store]);
  useEffect(() => {
    document.title = `${modules.find(module => module.page === page)?.title} · RelayHub`;
  }, [page]);
  const current = modules.find(module => module.page === page)!;
  const PlantsView = preparedModulePage("plants") ?? PlantsPage, AssetsView = preparedModulePage("assets") ?? AssetsPage;
  if (auth.loading) return <div className="platform-loading" role="status">正在验证登录状态…</div>;
  const can = (module: typeof current) => Boolean(moduleDestination(module.id, auth.permissions));
  const locked = !can(current);
  const canCreateTask = auth.permissions.includes("task:create");
  const settingsLockMessage = "仅超级管理员可访问和修改设置。";
  return <PageBoundary><ModuleNavigationProvider permissions={auth.permissions} paths={modulePaths} onUnavailable={() => notify("当前账号无法打开此模块。", true)}><ReportInboxProvider board={board}><div id="app-shell" className={`platform-shell ${collapsed ? "is-collapsed" : ""}`} data-view={page}>
    <a className="platform-skip" href="#platform-content" onClick={event => { event.preventDefault(); document.getElementById("platform-content")?.focus(); }}>跳转到内容</a>
    <aside className="platform-sidebar" aria-label="平台导航">
      <a className="platform-brand" href="#home" aria-label="RelayHub 平台总览"><img src={securityIcon} alt="" /><div><strong>RelayHub</strong><span>数据与设置中心</span></div></a>
      <div className="platform-sidebar-context"><img src={neewerLogo} alt="NEEWER" /><span>工程协作空间</span></div>
      <button className="platform-sidebar-toggle" type="button" aria-label={collapsed ? "展开侧边栏" : "折叠侧边栏"} aria-expanded={!collapsed} onClick={() => setCollapsed(!collapsed)}><Icon name="chevron" /></button>
      <nav aria-label="主导航">{(["工作台", "数据与配置"] as const).map(group => <div className="platform-nav-group" key={group}><p>{group}</p>{visibleModules(auth.permissions).filter(module => module.group === group).map(module => { const available = can(module); return <a key={module.id} className={available ? undefined : "is-locked"} href={moduleDestination(module.id, auth.permissions, modulePaths) || module.href} aria-label={module.title} aria-disabled={!available || undefined} title={!available && module.page === "settings" ? settingsLockMessage : collapsed ? `${module.title}${available ? "" : "（无权限）"}` : undefined} aria-current={module.page === page ? "page" : undefined} onClick={event => { if (available) return; event.preventDefault(); notify(module.page === "settings" ? settingsLockMessage : "当前账号没有访问此页面的权限。", true); }}><Icon name={available ? module.icon : "lock"} /><span>{module.title}</span></a>; })}</div>)}</nav>
      <div className="platform-sidebar-foot"><span className="platform-connection-dot" /><span>统一工作空间</span></div>
    </aside>
    <main className="platform-main" id="platform-content" tabIndex={-1}>
      <header className="platform-topbar">
        <div className="platform-breadcrumb"><span>RelayHub</span><span aria-hidden="true">/</span><strong>{current.title}</strong></div>
        <div className="platform-toolbar">
          <button className="platform-sync-status" type="button" data-state={orderPending ? "order" : sync} disabled={!orderPending || loading} title={orderPending ? "任务列表有变化，点击更新当前页" : `${syncLabel}：自动同步保留当前页面和未保存内容`} aria-label={orderPending ? "应用列表更新" : syncLabel} onClick={() => void refresh()}><i aria-hidden="true" /><span>{orderPending ? "更新列表" : syncLabel}</span></button>
          <div className="platform-task-actions" hidden={locked || !["tasks", "settings"].includes(page) || !board}>
            <button className="btn" id="refresh" disabled={loading} data-loading={loading || undefined} aria-busy={loading || undefined} aria-label={loading ? "正在刷新任务列表" : "刷新任务列表"} title={loading ? "正在刷新任务列表" : "刷新任务列表"} onClick={() => void refresh()}>刷新</button>
            {canCreateTask && <button className="btn primary" id="new-candidate" onClick={() => { if (!board?.projects.length) notify("需要新建项目。", true); else setNewTaskOpen(true); }}>新建任务</button>}
          </div>
          <div className="platform-personal-actions"><SignoffInbox board={board} /><ThemePicker /><AccountMenu onChangePassword={() => setPasswordOpen(true)} /></div>
        </div>
      </header>
      {["home", "tasks", "settings"].includes(page) && <>{error && !board && <div className="platform-error" role="alert"><h1>暂时无法读取工作空间</h1><p>{error}</p><button className="platform-button" onClick={() => void store.refresh().catch(() => {})}>重试</button></div>}{!board && !error && <div className="platform-loading" role="status">正在读取业务数据…</div>}</>}
      {locked ? <PermissionLocked title={`${current.title}暂不可用`} description={page === "settings" ? settingsLockMessage : undefined} /> : <>{board && <><div hidden={page !== "home"}><HomePage board={board} modulePaths={modulePaths} /></div>{(visited.has("tasks") || visited.has("settings")) && <Suspense fallback={<div className="platform-loading" role="status">正在载入业务视图…</div>}><TestingWorkspace board={board} view={page} store={store} linkedTaskId={linkedTaskId} consumeLinkedTask={consumeLinkedTask} newTaskOpen={newTaskOpen} closeNewTask={() => setNewTaskOpen(false)} /></Suspense>}</>}
      {visited.has("qa") && auth.permissions.includes("report:read") && <div hidden={page !== "qa"}><Suspense fallback={<p role="status">正在载入日报…</p>}><QaPage active={page === "qa"} /></Suspense></div>}
      {visited.has("reports") && auth.permissions.includes("report:read") && <div hidden={page !== "reports"}><Suspense fallback={<p role="status">正在载入报告…</p>}><ReleaseReportPage /></Suspense></div>}
      {visited.has("overtime") && auth.permissions.includes("overtime:read") && <div hidden={page !== "overtime"}><Suspense fallback={<p role="status">正在载入加班清单…</p>}><OvertimePage active={page === "overtime"} /></Suspense></div>}
      {page === "plants" && <Suspense fallback={<p role="status">正在载入植间来信…</p>}><PlantsView /></Suspense>}
      {page === "assets" && <Suspense fallback={<p role="status">正在载入资产管理…</p>}><AssetsView /></Suspense>}</>}
    </main>
  </div>{passwordOpen && <ChangePasswordDialog onClose={() => setPasswordOpen(false)} />}</ReportInboxProvider></ModuleNavigationProvider></PageBoundary>;
}
