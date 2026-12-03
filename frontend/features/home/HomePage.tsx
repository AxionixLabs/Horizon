import { PLATFORM_BRAND } from "../../../src/branding.js";
import { useAuth } from "../../app/auth.js";
import type { TaskWorkspaceBoard } from "../../../src/release-testing/task-catalog.js";
import { moduleDestination, visibleModules } from "../../app/module-navigation.js";
import { Icon } from "../../shared/Icon.js";

export function HomePage({ board, modulePaths = {} }: { board: TaskWorkspaceBoard; modulePaths?: Record<string, string> }) {
  const { permissions } = useAuth();
  const allowed = (permission?: string) => !permission || permissions.includes(permission);
  const counts = [
    ["项目集", board.projects.length], ["测试任务", board.taskOverview.total],
    ["适配平台", board.targets.filter(target => target.enabled).length],
    ["已配置人员", (board.personnel || []).filter(person => person.enabled).length],
  ];
  return <section className="platform-home" aria-labelledby="home-title">
    <div className="platform-intro"><div><p className="platform-eyebrow">{PLATFORM_BRAND.name} / 工作空间</p><h1 id="home-title">数据、配置与交付，在这里汇合</h1><p>从业务入口开始，查看进度、维护数据，让团队的每一次交付都有据可查。</p></div><a className="platform-primary" href="#tasks">进入任务管理<Icon name="arrow" /></a></div>
    <dl className="platform-metrics">{counts.map(([label, count]) => <div key={label}><dt>{label}</dt><dd>{count}</dd></div>)}</dl>
    <div className="platform-section-heading"><h2>业务入口</h2><span>选择要处理的工作</span></div>
    <div className="platform-module-grid">{visibleModules(permissions).filter(module => module.id !== "home" && module.id !== "settings").map(module => <a className={`platform-module-card module-${module.id}`} key={module.id} href={moduleDestination(module.id, permissions, modulePaths) || module.href}>
      <div className="platform-module-heading"><Icon name={allowed(module.permission) ? module.icon : "lock"} /><Icon name="arrow" /></div><h3>{module.title}</h3><p>{module.description}</p><span>{module.group}</span>
    </a>)}</div>
    <div className="platform-home-note"><Icon name="settings" /><div><h2>共享数据，从设置开始</h2><p>项目平台和人员配置供任务管理使用。先维护基础数据，再建立任务。</p></div><a href="#settings">{allowed("settings:read") ? "维护数据" : "需要管理员权限"}<Icon name={allowed("settings:read") ? "arrow" : "lock"} /></a></div>
  </section>;
}
