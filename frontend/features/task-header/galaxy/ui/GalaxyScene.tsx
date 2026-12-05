import { useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { HeaderSceneProps } from "../../contracts.js";
import { DailySky } from "./DailySky.js";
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
  const root = useRef<HTMLDivElement>(null), horizon = useRef<HTMLDivElement>(null), engine = useRef<GalaxyEngine | null>(null), latest = useRef(props);
  const [paused, setPaused] = useState(false), [backgroundState, setBackgroundState] = useState<"loading" | "ready" | "failed">("loading");
  useLayoutEffect(() => { latest.current = props; });
  useLayoutEffect(() => {
    if (!root.current) return;
    let instance: GalaxyEngine | null = null;
    try {
      instance = createGalaxyEngine(root.current, latest.current.effects ?? defaultEffects, {
        openExternal: url => latest.current.navigation.openExternal?.(url),
        showModuleAccess: (id, anchor) => {
          if (latest.current.showModuleAccess) latest.current.showModuleAccess(id, anchor);
          else if (latest.current.navigation.entries.some(entry => entry.id === id && entry.available)) latest.current.navigation.openModule(id);
        },
        openProjectAttention: (id, anchor) => latest.current.openProjectAttention?.(id, anchor),
        selectScope: next => latest.current.selectScope(next), openModule: id => latest.current.navigation.openModule(id), onError: () => latest.current.onError(),
        onReady: () => latest.current.onReady(),
      });
      engine.current = instance;
    } catch { latest.current.onError(); }
    return () => { engine.current = null; instance?.dispose(); };
  }, []);
  useLayoutEffect(() => { engine.current?.setEffects(effects); }, [effects]);
  useLayoutEffect(() => { engine.current?.update({ model, scope, entries: navigation.entries }); }, [model, scope, navigation.entries]);
  useLayoutEffect(() => { engine.current?.setActivity({ active, reducedMotion, paused: paused || Boolean(props.interactionPaused) }); }, [active, reducedMotion, paused, props.interactionPaused]);
  useLayoutEffect(() => {
    const space = root.current, scene = space?.parentElement, glow = horizon.current;
    if (!space || !scene || !glow) return;
    let target = 50, current = 50, frame = 0;
    const write = () => {
      frame = 0;
      const delta = target - current;
      current += delta * .14;
      glow.style.setProperty("--horizon-glow-left", `${current}%`);
      if (Math.abs(delta) > .08) frame = requestAnimationFrame(write);
    };
    const move = (event: PointerEvent) => {
      if (event.pointerType === "touch") return;
      const rect = scene.getBoundingClientRect();
      if (!rect.width) return;
      target = Math.max(14, Math.min(86, (event.clientX - rect.left) / rect.width * 100));
      if (reducedMotion) { current = target; glow.style.setProperty("--horizon-glow-left", `${current}%`); return; }
      if (!frame) frame = requestAnimationFrame(write);
    };
    const leave = () => {
      target = 50;
      if (reducedMotion) { current = target; glow.style.setProperty("--horizon-glow-left", `${current}%`); return; }
      if (!frame) frame = requestAnimationFrame(write);
    };
    glow.style.setProperty("--horizon-glow-left", "50%");
    scene.addEventListener("pointermove", move, { passive: true });
    scene.addEventListener("pointerleave", leave, { passive: true });
    return () => {
      scene.removeEventListener("pointermove", move);
      scene.removeEventListener("pointerleave", leave);
      if (frame) cancelAnimationFrame(frame);
    };
  }, [reducedMotion]);
  const icon = (path: string) => <svg viewBox="0 0 24 24" aria-hidden="true"><path d={path} /></svg>;
  const controls = <div className="galaxy-controls">
    <button type="button" aria-label={paused ? "开启动效" : "暂停动态"} aria-pressed={paused} onClick={() => setPaused(value => !value)}>{icon(paused || reducedMotion ? "m8 5 11 7-11 7Z" : "M9 5v14M15 5v14")}</button>
    <button type="button" aria-label="重置视角" onClick={() => engine.current?.reset()}>{icon("M4 10a8 8 0 1 1 2 8M4 4v6h6")}</button>
    {onToggleFullscreen && <button type="button" aria-label={fullscreen ? "退出放大" : "放大星场"} aria-pressed={Boolean(fullscreen)} onClick={onToggleFullscreen}>{icon("M8 3H3v5m13-5h5v5M3 16v5h5m13-5v5h-5")}</button>}
  </div>;
  return <section className="galaxy-scene" data-enlarged={Boolean(props.enlarged)} data-background-state={backgroundState} aria-busy={backgroundState === "loading"} aria-label="项目星系">
    <DailySky active={active} fullscreen={fullscreen ?? props.enlarged} reducedMotion={reducedMotion} onStateChange={setBackgroundState} />
    <div ref={horizon} className="galaxy-horizon" aria-hidden="true"><span className="galaxy-horizon-rays" /><span className="galaxy-horizon-body" /><span className="galaxy-horizon-glow" /></div>
    <div ref={root} className="galaxy-space" tabIndex={0} role="group" aria-label="项目星系，点击查看项目或访问页面，拖动自由旋转当前星系，Shift 拖动侧转，滚轮或双指缩放，双指旋转，方向键调整视角，Home 键复位当前星系" />
    {controlsHost && createPortal(controls, controlsHost)}
  </section>;
}
