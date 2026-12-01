import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { HeaderSceneProps } from "./contracts.js";
import { HeaderSceneSlot, type HeaderSceneSource } from "./HeaderSceneSlot.js";
import { useHeaderActivity } from "./useHeaderActivity.js";
import { useHeaderPresentation } from "./useHeaderPresentation.js";
import { HeaderAccessNotice } from "./HeaderAccessNotice.js";
import "./header-host.css";

export type HeaderHostProps = Pick<HeaderSceneProps, "model" | "scope" | "selectScope" | "navigation" | "openProjectAttention" | "interactionPaused"> & HeaderSceneSource & {
  id?: string;
  active: boolean;
  /** Business content stays outside the scene boundary and survives scene failures. */
  leadingContent?: ReactNode;
};

export function HeaderHost({ id, active, scene, loadScene, leadingContent, ...sceneProps }: HeaderHostProps) {
  const [collapsed, setCollapsed] = useState(true);
  const [opened, setOpened] = useState(false);
  const [controlsHost, setControlsHost] = useState<HTMLDivElement | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [access, setAccess] = useState<{ id: string; anchor: HTMLElement } | null>(null);
  const root = useRef<HTMLElement>(null);
  const frame = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLElement>(null);
  const sceneSlot = useRef<HTMLDivElement>(null);
  const contentId = useId();
  const activity = useHeaderActivity(root, active && !collapsed);
  const accessEntry = sceneProps.navigation.entries.find(entry => entry.id === access?.id);
  const notice = activity.active && accessEntry && access?.anchor.isConnected ? access : null;
  useEffect(() => { if (!notice) setAccess(null); }, [notice]);
  const presentation = useHeaderPresentation(root, frame, active, activity.reducedMotion);
  const retry = useCallback(() => setAttempt(value => value + 1), []);
  useEffect(() => { if (!active) setCollapsed(true); }, [active]);
  useLayoutEffect(() => {
    const element = sceneSlot.current;
    if (!element || presentation.enlarged) return;
    const rememberSize = () => {
      if (element.querySelector(".task-header-unavailable") || content.current?.getAnimations().some(animation => animation.playState === "running")) return;
      const height = element.getBoundingClientRect().height;
      if (height > 0) element.style.setProperty("--header-scene-height", `${height}px`);
    };
    const observer = new ResizeObserver(rememberSize);
    observer.observe(element);
    return () => observer.disconnect();
  }, [presentation.enlarged]);
  const toggle = () => {
    setOpened(true);
    presentation.resetSize();
    setCollapsed(current => !current);
  };
  const source: HeaderSceneSource = scene ? { scene } : { loadScene: loadScene! };

  return <div ref={frame} className="task-hero-frame"><section ref={root} className="task-hero" id={id} popover={presentation.enlarged ? "manual" : undefined} data-collapsed={collapsed} data-enlarged={presentation.enlarged} aria-label="任务门头">
    <div className="task-hero-toolbar">
      <div className="task-header-tools" ref={setControlsHost} inert={collapsed} aria-hidden={collapsed} />
      <button ref={presentation.sizeButton} type="button" className="task-hero-size" hidden={collapsed} aria-pressed={presentation.enlarged} aria-label={presentation.enlarged ? "退出全屏" : "全屏查看星图"} title={presentation.enlarged ? "退出全屏（Esc）" : "全屏查看星图"} onClick={presentation.toggleSize}>
        <svg viewBox="0 0 18 18" aria-hidden="true"><path d={presentation.enlarged ? "M2 6h4V2m6 0v4h4M2 12h4v4m6 0v-4h4" : "M6 2H2v4m10-4h4v4M2 12v4h4m10-4v4h-4"} /></svg>
      </button>
      <button type="button" className="task-hero-toggle" aria-controls={contentId} aria-expanded={!collapsed} aria-label={collapsed ? "展开门头" : "收起门头"} title={collapsed ? "展开门头" : "收起门头"} onClick={toggle}>
        <svg viewBox="0 0 18 18" aria-hidden="true"><path d="m5 7 4 4 4-4" /></svg>
      </button>
    </div>
    <div className="task-hero-panel" id={contentId} inert={collapsed} aria-hidden={collapsed}>
      <div className="task-hero-clip"><article ref={content} className="task-header-content" data-layout={leadingContent && !presentation.enlarged ? "split" : "full"}>
        {leadingContent && <div className="task-header-leading" hidden={presentation.enlarged}>{leadingContent}</div>}
        <div ref={sceneSlot} className="task-header-scene">
          {opened && <HeaderSceneSlot key={attempt} {...source} {...sceneProps} {...activity}
            showModuleAccess={(id, anchor) => setAccess(current => current?.id === id && current.anchor === anchor ? current : { id, anchor })}
            interactionPaused={sceneProps.interactionPaused || Boolean(notice)}
            controlsHost={controlsHost} enlarged={presentation.enlarged} retry={retry} />}
        </div>
      </article></div>
    </div>
    {notice && <HeaderAccessNotice key={`${notice.id}/${accessEntry!.available}`} title={accessEntry!.title} anchor={notice.anchor} authorized={accessEntry!.available}
      reducedMotion={activity.reducedMotion} prepare={() => sceneProps.navigation.prepareModule?.(notice.id) ?? Promise.resolve()}
      onContinue={() => { sceneProps.navigation.openModule(notice.id); setAccess(null); }} onClose={() => setAccess(null)} />}
  </section></div>;
}
