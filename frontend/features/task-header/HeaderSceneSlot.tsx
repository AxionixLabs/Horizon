import { Component, Suspense, lazy, useCallback, useMemo, useState, type ComponentType, type ReactNode } from "react";
import type { HeaderSceneProps } from "./contracts.js";

export type HeaderSceneLoader = () => Promise<{ default: ComponentType<HeaderSceneProps> }>;
export type HeaderSceneSource = { scene: ComponentType<HeaderSceneProps>; loadScene?: never } | { scene?: never; loadScene: HeaderSceneLoader };

/** One boundary per attempt. A disposed renderer cannot fail its replacement. */
class SceneBoundary extends Component<{ children: (onError: () => void) => ReactNode; retry: () => void }, { failed: boolean }> {
  state = { failed: false };
  private disposed = false;
  private reportError = () => { if (!this.disposed) this.setState({ failed: true }); };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidMount() { this.disposed = false; }
  componentWillUnmount() { this.disposed = true; }
  render() {
    if (this.state.failed) return <div className="task-header-reveal task-header-reveal-failed" data-ready="true">
      <div className="task-header-unavailable" role="status">
        <strong>星图暂时无法显示</strong><p>可继续通过下方项目选择器查看任务。</p>
        <button type="button" onClick={this.props.retry}>重新加载星图</button>
      </div>
    </div>;
    return this.props.children(this.reportError);
  }
}

export function HeaderSceneSlot({ scene, loadScene, retry, ...props }: HeaderSceneSource & Omit<HeaderSceneProps, "onError" | "onReady"> & { retry: () => void }) {
  // Recreated only when the host starts a new attempt, not on model updates or folds.
  const Scene = useMemo(() => scene ?? lazy(loadScene!), [scene, loadScene]);
  const [ready, setReady] = useState(false), [revealed, setRevealed] = useState(false);
  const onReady = useCallback(() => setReady(true), []);
  return <SceneBoundary retry={retry}>{onError => <div className="task-header-reveal" data-ready={ready} data-active={props.active} data-reduced-motion={props.reducedMotion} aria-busy={!ready}>
    <div className="task-header-renderer" inert={!ready}>
      <Suspense fallback={null}><Scene {...props} onReady={onReady} onError={onError} /></Suspense>
    </div>
    {(!ready || !revealed && !props.reducedMotion) && <div className="task-header-loading" role="status" aria-hidden={ready} onTransitionEnd={event => {
      if (ready && event.target === event.currentTarget && event.propertyName === "opacity") setRevealed(true);
    }}>
      <div className="task-header-loading-orbits" aria-hidden="true">
        <span className="task-header-loading-orbit"><i /></span>
        <span className="task-header-loading-orbit"><i /></span>
        <span className="task-header-loading-star" />
      </div>
      <span>正在载入星图</span>
    </div>}
  </div>}</SceneBoundary>;
}
