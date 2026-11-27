import { Component, Suspense, useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type ComponentType, type ReactNode } from "react";
import type { HeaderSceneProps } from "./contracts.js";
import { useHeaderActivity } from "./useHeaderActivity.js";
import "./header-host.css";

class SceneBoundary extends Component<{ fallback: ReactNode; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() { return this.state.failed ? this.props.fallback : this.props.children; }
}

export interface HeaderHostProps extends Pick<HeaderSceneProps, "model" | "scope" | "selectScope" | "navigation"> {
  id?: string;
  active: boolean;
  scene: ComponentType<HeaderSceneProps>;
  /** Business content stays outside the scene boundary and survives scene failures. */
  leadingContent?: ReactNode;
}

export function HeaderHost({ id, active, scene: Scene, leadingContent, ...sceneProps }: HeaderHostProps) {
  const [collapsed, setCollapsed] = useState(true);
  const [controlsHost, setControlsHost] = useState<HTMLDivElement | null>(null);
  const [failed, setFailed] = useState(false), [attempt, setAttempt] = useState(0);
  const root = useRef<HTMLElement>(null);
  const sceneSlot = useRef<HTMLDivElement>(null);
  const contentId = useId();
  const activity = useHeaderActivity(root, active && !collapsed);
  const onError = useCallback(() => setFailed(true), []);
  useEffect(() => { if (!active) setCollapsed(true); }, [active]);
  useLayoutEffect(() => {
    const element = sceneSlot.current;
    if (!element) return;
    const rememberSize = () => {
      const height = element.getBoundingClientRect().height;
      if (height > 0) element.style.setProperty("--header-scene-height", `${height}px`);
    };
    const observer = new ResizeObserver(rememberSize);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const fallback = <div className="task-header-unavailable" role="status"><strong>星图暂时无法显示</strong><p>可继续通过下方项目选择器查看任务。</p>{failed && <button type="button" onClick={() => { setFailed(false); setAttempt(value => value + 1); }}>重新加载星图</button>}</div>;

  return <section ref={root} className="task-hero" id={id} data-collapsed={collapsed} aria-label="任务门头">
    <div className="task-hero-toolbar">
      <div className="task-header-tools" ref={setControlsHost} inert={collapsed} aria-hidden={collapsed} />
      <button type="button" className="task-hero-toggle" aria-controls={contentId} aria-expanded={!collapsed} aria-label={collapsed ? "展开门头" : "收起门头"} title={collapsed ? "展开门头" : "收起门头"} onClick={() => setCollapsed(current => !current)}>
        <svg viewBox="0 0 18 18" aria-hidden="true"><path d="m5 7 4 4 4-4" /></svg>
      </button>
    </div>
    <div className="task-hero-panel" id={contentId} inert={collapsed} aria-hidden={collapsed}>
      <div className="task-hero-clip"><article className="task-header-content" data-layout={leadingContent ? "split" : "full"}>
        {leadingContent}
        <div ref={sceneSlot} className="task-header-scene"><SceneBoundary key={attempt} fallback={fallback}>
          {failed ? fallback : <Suspense fallback={<div className="task-header-unavailable" role="status">正在载入星图…</div>}>
            <Scene {...sceneProps} {...activity} controlsHost={controlsHost} onError={onError} />
          </Suspense>}
        </SceneBoundary></div>
      </article></div>
    </div>
  </section>;
}
