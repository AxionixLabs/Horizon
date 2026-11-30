import { useEffect, useRef, useState } from "react";
import { beijingDay, dailySkyIndex } from "../model/daily-sky.js";
import { skies, type Sky } from "../render/backgrounds.js";

type BackgroundState = "loading" | "ready" | "failed";
interface SkyState { day: number; current: Sky | null; previous: Sky | null; pending: Sky | null; status: BackgroundState }

function SkyImage({ sky, visible, fullscreen, ready, failed, settled }: {
  sky: Sky; visible: boolean; fullscreen: boolean;
  ready: (sky: Sky) => void; failed: (sky: Sky) => void; settled: (sky: Sky) => void;
}) {
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  return <picture>
    <source media="(max-width: 700px)" srcSet={`${sky.portrait} 720w, ${sky.portraitRetina} 1440w`} sizes="100vw" />
    <img className="galaxy-background" data-ready={visible} data-sky={sky.id}
      src={sky.desktop} srcSet={`${sky.desktop} 2560w, ${sky.desktop4k} 4096w, ${sky.desktopUltra} 5600w`}
      sizes={fullscreen ? "(min-aspect-ratio: 8/3) 100vw, 266.667vh" : "(max-width: 1100px) 1440px, (max-width: 1494px) 1494px, 100vw"}
      alt="" aria-hidden="true" draggable={false} decoding="async" fetchPriority="high"
      onLoad={event => {
        const image = event.currentTarget, source = image.currentSrc;
        void image.decode().then(() => { if (mounted.current && image.currentSrc === source) ready(sky); }, () => {
          if (mounted.current && image.currentSrc === source) failed(sky);
        });
      }} onError={() => failed(sky)}
      onTransitionEnd={event => { if (event.target === event.currentTarget && event.propertyName === "opacity" && visible) settled(sky); }} />
  </picture>;
}

/** No midnight timer or extra animation loop. Change dates only when entering the scene. */
export function DailySky({ active, fullscreen = false, reducedMotion, onStateChange }: {
  active: boolean; fullscreen?: boolean; reducedMotion: boolean; onStateChange: (state: BackgroundState) => void;
}) {
  const [state, setState] = useState<SkyState>(() => {
    const day = beijingDay(Date.now());
    return { day, current: null, previous: null, pending: skies[dailySkyIndex(day, skies.length)]!, status: "loading" };
  });
  useEffect(() => {
    if (!active) return;
    const day = beijingDay(Date.now());
    setState(current => {
      if (current.day === day) return current;
      const sky = skies[dailySkyIndex(day, skies.length)]!;
      return { ...current, day, previous: null, pending: current.current?.id === sky.id ? null : sky, status: current.current?.id === sky.id ? "ready" : "loading" };
    });
  }, [active]);
  useEffect(() => { onStateChange(state.status); }, [state.status, onStateChange]);
  useEffect(() => { if (reducedMotion) setState(current => current.previous ? { ...current, previous: null } : current); }, [reducedMotion]);
  const ready = (sky: Sky) => setState(current => current.pending?.id !== sky.id ? current
    : { ...current, previous: reducedMotion ? null : current.current, current: sky, pending: null, status: "ready" });
  const failed = (sky: Sky) => setState(current => {
    if (current.pending?.id !== sky.id) return current;
    if (current.current) return { ...current, pending: null, status: "ready" };
    // First visit can fall back to the original Milky Way; never retry in a loop.
    return { ...current, pending: sky.id === skies[0].id ? null : skies[0], status: sky.id === skies[0].id ? "failed" : "loading" };
  });
  const settled = (sky: Sky) => setState(current => current.previous && current.current?.id === sky.id ? { ...current, previous: null } : current);
  const credit = state.current ?? state.pending;
  return <>
    {[state.previous, state.current, state.pending].filter((sky): sky is Sky => Boolean(sky)).map(sky =>
      <SkyImage key={sky.id} sky={sky} visible={sky.id !== state.pending?.id} fullscreen={fullscreen} ready={ready} failed={failed} settled={settled} />)}
    {credit && <span className="galaxy-credit"><a href={credit.source} target="_blank" rel="noreferrer" title={credit.name}>{credit.credit}</a><span>·</span><a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noreferrer" title="背景经裁切与调色">CC BY 4.0 · 已调整</a></span>}
  </>;
}
