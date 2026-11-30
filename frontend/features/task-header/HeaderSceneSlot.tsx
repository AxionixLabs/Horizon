import { Component, Suspense, lazy, useMemo, type ComponentType, type ReactNode } from "react";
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
    if (this.state.failed) return <div className="task-header-unavailable" role="status">
      <strong>星图暂时无法显示</strong><p>可继续通过下方项目选择器查看任务。</p>
      <button type="button" onClick={this.props.retry}>重新加载星图</button>
    </div>;
    return this.props.children(this.reportError);
  }
}

export function HeaderSceneSlot({ scene, loadScene, retry, ...props }: HeaderSceneSource & Omit<HeaderSceneProps, "onError"> & { retry: () => void }) {
  // Recreated only when the host starts a new attempt, not on model updates or folds.
  const Scene = useMemo(() => scene ?? lazy(loadScene!), [scene, loadScene]);
  return <SceneBoundary retry={retry}>{onError => <Suspense fallback={<div className="task-header-unavailable" role="status">正在载入星图…</div>}>
    <Scene {...props} onError={onError} />
  </Suspense>}</SceneBoundary>;
}
