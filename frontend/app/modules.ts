export type PageId = "home" | "tasks" | "settings" | "qa" | "reports" | "plants" | "assets" | "overtime";
export type IconName = "home" | "tasks" | "settings" | "report" | "calendar" | "chevron" | "arrow" | "theme" | "close" | "lock" | "logout" | "crown" | "shield" | "user" | "key" | "plant" | "devices";

export interface PlatformModule {
  id: string;
  title: string;
  description: string;
  group: "工作台" | "数据与配置";
  icon: IconName;
  href: string;
  page?: PageId;
  permission?: string;
  hideWhenUnavailable?: boolean;
}

// Plants and assets register permission-gated placeholders; their business APIs
// and operation permissions will be implemented by the owners of those modules.
export const modules: readonly PlatformModule[] = [
  { id: "home", title: "平台总览", description: "业务入口与数据概况", group: "工作台", icon: "home", href: "#home", page: "home" },
  { id: "tasks", title: "任务管理", description: "项目集、测试进度与交付记录", group: "工作台", icon: "tasks", href: "#tasks", page: "tasks", permission: "management:read" },
  { id: "qa", title: "缺陷日报", description: "App 与 Web 未闭环缺陷回顾", group: "工作台", icon: "report", href: "#qa", page: "qa", permission: "report:read" },
  { id: "reports", title: "发布报告", description: "冻结报告、缺陷清单与下载", group: "工作台", icon: "report", href: "#reports", page: "reports", permission: "report:read" },
  { id: "assets", title: "资产管理", description: "手机、平板与电脑 · 待开发", group: "工作台", icon: "devices", href: "#assets", page: "assets", permission: "management:read" },
  { id: "overtime", title: "加班清单", description: "年度记录、月历与加班产物", group: "工作台", icon: "calendar", href: "#overtime", page: "overtime", permission: "overtime:read" },
  { id: "plants", title: "植间来信", description: "植物养护空间 · 待开发", group: "工作台", icon: "plant", href: "#plants", page: "plants", permission: "plants:read", hideWhenUnavailable: true },
  { id: "settings", title: "数据设置", description: "项目平台与人员配置", group: "数据与配置", icon: "settings", href: "#settings", page: "settings", permission: "settings:read" },
];

export function resolvePage(location: Pick<Location, "hash" | "search">): PageId {
  const page = location.hash.split("?")[0];
  if (page === "#qa" || page === "#reports" || page === "#plants" || page === "#assets" || page === "#overtime") return page.slice(1) as PageId;
  if (location.hash === "#settings" || (!location.hash && new URLSearchParams(location.search).get("view") === "settings")) return "settings";
  if (["#tasks", "#overview", "#execution", "#evidence", "#projects"].includes(location.hash)) return "tasks";
  return "home";
}
