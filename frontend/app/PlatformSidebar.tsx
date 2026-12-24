import { useId, useLayoutEffect, useRef } from "react";
import { PLATFORM_BRAND } from "../../src/branding.js";
import neewerLogo from "../assets/neewer.png";
import { Icon } from "../shared/Icon.js";
import { isAssetOnlyPermissions, type PageId } from "./modules.js";
import { moduleDestination, visibleModules } from "./module-navigation.js";
import { useNavigationGlass } from "./useNavigationGlass.js";
import "./platform-sidebar.css";

export function PlatformSidebar({ page, collapsed, onToggle, permissions, paths, onDenied }: {
  page: PageId; collapsed: boolean; onToggle: () => void; permissions: readonly string[];
  paths: Readonly<Record<string, string>>; onDenied: (message: string) => void;
}) {
  const root = useRef<HTMLElement>(null), nav = useRef<HTMLElement>(null), lens = useRef<HTMLDivElement>(null);
  const sheen = useRef<HTMLDivElement>(null);
  const entries = visibleModules(permissions);
  const assetOnly = isAssetOnlyPermissions(permissions);
  useNavigationGlass(root, nav, lens, sheen, `${page}:${collapsed}:${entries.map(entry => entry.id).join(",")}`);
  const filterId = `nav-glass-${useId().replace(/:/g, "")}`;
  const filter = useRef<SVGFEImageElement>(null);
  useLayoutEffect(() => { filter.current?.setAttribute("href", edgeDisplacement()); }, []);
  return <aside ref={root} className="platform-sidebar" aria-label="平台导航">
    <div className="platform-sidebar-underlay" aria-hidden="true" />
    <div className="platform-sidebar-material" aria-hidden="true"><div ref={sheen} className="platform-sidebar-sheen" /></div>
    <svg className="platform-nav-optics" aria-hidden="true" focusable="false"><defs>
      <filter id={filterId} x="0" y="0" width="100%" height="100%" colorInterpolationFilters="sRGB">
        <feImage ref={filter} width="100%" height="100%" preserveAspectRatio="none" result="edge" />
        <feDisplacementMap in="SourceGraphic" in2="edge" scale="9" xChannelSelector="R" yChannelSelector="G" />
      </filter>
    </defs></svg>
    <a className="platform-brand" href={assetOnly ? "#assets" : "#home"} aria-label={`${PLATFORM_BRAND.name} ${assetOnly ? "资产管理" : "平台总览"}`}><img src={PLATFORM_BRAND.logoUrl} alt="" /><div><strong>{PLATFORM_BRAND.name}</strong><span>{PLATFORM_BRAND.description}</span></div></a>
    <div className="platform-sidebar-context"><img src={neewerLogo} alt="NEEWER" /></div>
    <button className="platform-sidebar-toggle" type="button" aria-label={collapsed ? "展开侧边栏" : "折叠侧边栏"} aria-expanded={!collapsed} onClick={onToggle}><Icon name="chevron" /></button>
    <nav ref={nav} aria-label="主导航">
      <div ref={lens} className="platform-nav-lens" aria-hidden="true"><div className="platform-nav-lens-optics" style={{ backdropFilter: `url("#${filterId}") blur(2px)` }} /><div className="platform-nav-lens-surface" /></div>
      {(["工作台", "数据与配置"] as const).filter(group => entries.some(item => item.group === group)).map(group => <div className="platform-nav-group" key={group}><p>{group}</p>{entries.filter(module => module.group === group).map(module => {
        const destination = moduleDestination(module.id, permissions, paths);
        const denied = module.page === "settings" ? "仅超级管理员可访问和修改设置。" : "当前账号没有访问此页面的权限。";
        return <a key={module.id} className={destination ? undefined : "is-locked"} href={destination || module.href} aria-label={module.title}
          aria-disabled={!destination || undefined} title={!destination ? denied : collapsed ? module.title : undefined}
          aria-current={module.page === page ? "page" : undefined} onClick={event => { if (!destination) { event.preventDefault(); onDenied(denied); } }}>
          <Icon name={destination ? module.icon : "lock"} /><span>{module.title}</span>
        </a>;
      })}</div>)}
    </nav>
    <div className="platform-sidebar-foot"><span className="platform-connection-dot" /><span>统一工作空间</span></div>
  </aside>;
}

let displacement: string | undefined;
/** One small, cached optical map. Only the selection's rim refracts; text is on a separate layer. */
function edgeDisplacement(): string {
  if (displacement) return displacement;
  const canvas = document.createElement("canvas");
  canvas.width = 192; canvas.height = 48;
  const context = canvas.getContext("2d");
  if (!context) return "";
  const image = context.createImageData(192, 48), radius = 12;
  for (let y = 0; y < 48; y++) for (let x = 0; x < 192; x++) {
    const px = x - 95.5, py = y - 23.5, qx = Math.abs(px) - (96 - radius), qy = Math.abs(py) - (24 - radius);
    const dx = Math.max(qx, 0), dy = Math.max(qy, 0), length = Math.hypot(dx, dy);
    const distance = length + Math.min(Math.max(qx, qy), 0) - radius;
    const amount = distance <= 0 ? Math.max(0, 1 + distance / 7) ** 2 * 100 : 0;
    const nx = length ? dx / length : qx > qy ? 1 : 0, ny = length ? dy / length : qy >= qx ? 1 : 0;
    const index = (y * 192 + x) * 4;
    image.data[index] = 128 + Math.sign(px) * nx * amount;
    image.data[index + 1] = 128 + Math.sign(py) * ny * amount;
    image.data[index + 2] = 128; image.data[index + 3] = 255;
  }
  context.putImageData(image, 0, 0);
  return displacement = canvas.toDataURL();
}
