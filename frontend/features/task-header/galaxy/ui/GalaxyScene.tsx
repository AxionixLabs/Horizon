import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { HeaderSceneProps } from "../../contracts.js";
import { assetUrls } from "../render/assets.js";
import { createGalaxyEngine } from "../runtime/engine.js";
import { defaultEffects } from "../effects/registry.js";
import type { GalaxyEffectDefinition } from "../effects/types.js";
import type { GalaxyEngine } from "../model/types.js";
import "./galaxy.css";

export interface GalaxySceneProps extends HeaderSceneProps {
  readonly effects?: readonly GalaxyEffectDefinition[];
  /** The host owns presentation. The scene never changes body or global routing. */
  readonly fullscreen?: boolean;
  onToggleFullscreen?: () => void;
}
export function GalaxyScene(props: GalaxySceneProps) {
  const { model, scope, navigation, active, reducedMotion, controlsHost, effects = defaultEffects, fullscreen, onToggleFullscreen } = props;
  const root = useRef<HTMLDivElement>(null), engine = useRef<GalaxyEngine | null>(null), latest = useRef(props);
  const [paused, setPaused] = useState(false), [backgroundState, setBackgroundState] = useState<"loading" | "ready" | "failed">("loading");
  useLayoutEffect(() => { latest.current = props; });
  useLayoutEffect(() => {
    if (!root.current) return;
    let instance: GalaxyEngine | null = null;
    try {
      instance = createGalaxyEngine(root.current, latest.current.effects ?? defaultEffects, {
        openProjectAttention: (id, anchor) => latest.current.openProjectAttention?.(id, anchor),
        openAttention: (anchor, preview) => latest.current.openAttention?.(anchor, preview),
        selectScope: next => latest.current.selectScope(next), openModule: id => latest.current.navigation.openModule(id), onError: () => latest.current.onError(),
        onReady: () => latest.current.onReady(),
      });
      engine.current = instance;
    } catch { latest.current.onError(); }
    return () => { engine.current = null; instance?.dispose(); };
  }, []);
  useLayoutEffect(() => { engine.current?.setEffects(effects); }, [effects]);
  useLayoutEffect(() => { engine.current?.update({ model, scope, entries: navigation.entries, attentionOpen: props.attentionOpen }); }, [model, scope, navigation.entries, props.attentionOpen]);
  useEffect(() => { engine.current?.setActivity({ active, reducedMotion, paused: paused || Boolean(props.interactionPaused) }); }, [active, reducedMotion, paused, props.interactionPaused]);
  const icon = (path: string) => <svg viewBox="0 0 24 24" aria-hidden="true"><path d={path} /></svg>;
  const controls = <div className="galaxy-controls">
    <button type="button" aria-label={paused ? "开启动效" : "暂停动态"} aria-pressed={paused} onClick={() => setPaused(value => !value)}>{icon(paused || reducedMotion ? "m8 5 11 7-11 7Z" : "M9 5v14M15 5v14")}</button>
    <button type="button" aria-label="重置视角" onClick={() => engine.current?.reset()}>{icon("M4 10a8 8 0 1 1 2 8M4 4v6h6")}</button>
    {onToggleFullscreen && <button type="button" aria-label={fullscreen ? "退出放大" : "放大星场"} aria-pressed={Boolean(fullscreen)} onClick={onToggleFullscreen}>{icon("M8 3H3v5m13-5h5v5M3 16v5h5m13-5v5h-5")}</button>}
  </div>;
  return <section className="galaxy-scene" data-enlarged={Boolean(props.enlarged)} data-background-state={backgroundState} aria-busy={backgroundState === "loading"} aria-label="项目星系">
    <picture>
      <source media="(max-width: 700px)" srcSet={`${assetUrls.backgroundPortrait} 720w, ${assetUrls.backgroundPortraitRetina} 1440w`} sizes="100vw" />
      <img className="galaxy-background" src={assetUrls.background} srcSet={`${assetUrls.background} 2560w, ${assetUrls.background4k} 4096w, ${assetUrls.backgroundUltra} 5600w`}
        sizes={fullscreen ? "(min-aspect-ratio: 8/3) 100vw, 266.667vh" : "(max-width: 1100px) 1440px, (max-width: 1494px) 1494px, 100vw"} alt="" aria-hidden="true" draggable={false} decoding="async" fetchPriority="high"
        onLoad={() => setBackgroundState("ready")} onError={() => setBackgroundState("failed")} />
    </picture>
    <div ref={root} className="galaxy-space" tabIndex={0} role="group" aria-label="项目星系，点击筛选，拖动自由旋转当前星系，Shift 拖动侧转，滚轮或双指缩放，双指旋转，方向键调整视角，Home 键复位当前星系" />
    <span className="galaxy-credit"><a href="https://www.eso.org/public/images/eso0932a/" target="_blank" rel="noreferrer">ESO/S. Brunier</a><span>·</span><a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noreferrer" title="背景经旋转、裁切与调色">CC BY 4.0 · 已调整</a></span>
    {controlsHost && createPortal(controls, controlsHost)}
  </section>;
}
