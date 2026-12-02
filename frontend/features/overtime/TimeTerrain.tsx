import { memo, useEffect, useMemo, useRef } from "react";

const WIDTH = 1200, HEIGHT = 140, FRAMES = 16;
const number = (value: number) => value.toFixed(2);

function terrainLayers(year: number) {
  const phase = year * .79;
  const curve = (x: number, layer: number) => 18 + layer * 18 + Math.sin(x / 150 + phase + layer * .2) * (11 + layer * .4)
    + Math.sin(x / 66 + phase * .4 + layer * .42) * 4 + Math.cos(x / 330 + layer) * 7 + Math.tanh((x - (460 + Math.sin(phase) * 180) - layer * 7) / 18) * 4;
  return Array.from({ length: 6 }, (_, layer) => {
    const frames = Array.from({ length: FRAMES }, (_, frame) => {
      const angle = frame / FRAMES * Math.PI * 2;
      const drift = Math.sin(angle) * (12 - layer);
      const ripple = (x: number) => Math.sin(x / 220 - angle + layer * .22) * (3.4 - layer * .22);
      const edge = (offset = 0) => Array.from({ length: 121 }, (_, i) => {
        const x = i * 10;
        return `${i ? "L" : "M"}${x} ${number(curve(x - drift, layer) + ripple(x) + offset)}`;
      }).join(" ");
      const outline = edge();
      // Grain travels with its own layer; one compound path avoids hundreds of animators.
      const grain = Array.from({ length: 27 }, (_, i) => {
        const origin = (i * 97.13 + year * .19 + layer * 41) % WIDTH, x = origin + drift;
        const y = curve(origin, layer) + ripple(x) + 4 + (i % 4) * 2;
        return `M${number(x)} ${number(y)}l${2 + i % 5} ${i % 2 ? .4 : -.3}`;
      }).join(" ");
      return { fill: `${outline} L${WIDTH} ${HEIGHT + 12} L0 ${HEIGHT + 12}Z`, outline, fine: `${edge(3)} ${edge(6)}`, grain };
    });
    // Reuse the exact first frame so the loop has no rounding seam.
    frames.push(frames[0]!);
    return { duration: `${24 + layer * 3.2}s`, frames };
  });
}

export const TimeTerrain = memo(function TimeTerrain({ year, active }: { year: number; active: boolean }) {
  const svg = useRef<SVGSVGElement>(null), layers = useMemo(() => terrainLayers(year), [year]);
  useEffect(() => {
    const root = svg.current;
    if (!root) return;
    const reduced = matchMedia("(prefers-reduced-motion: reduce)");
    let inView = false;
    const sync = () => {
      const running = active && inView && !document.hidden && !reduced.matches;
      if (running) root.unpauseAnimations(); else root.pauseAnimations();
      root.dataset.motion = running ? "running" : "paused";
    };
    sync();
    const observer = new IntersectionObserver(([entry]) => { inView = Boolean(entry?.isIntersecting); sync(); });
    observer.observe(root);
    document.addEventListener("visibilitychange", sync); reduced.addEventListener("change", sync);
    return () => { observer.disconnect(); document.removeEventListener("visibilitychange", sync); reduced.removeEventListener("change", sync); root.pauseAnimations(); };
  }, [active]);
  return <svg ref={svg} className="time-terrain" viewBox={`0 0 ${WIDTH} ${HEIGHT}`} preserveAspectRatio="none" aria-hidden="true" focusable="false" data-motion="paused">
    {layers.map(({ duration, frames }, layer) => <g key={layer}>
      <path d={frames[0]!.fill} fill={`var(--ot-layer${layer + 1})`}><animate attributeName="d" dur={duration} repeatCount="indefinite" values={frames.map(frame => frame.fill).join(";")} /></path>
      {layer === 3 && <path d={frames[0]!.outline} fill="none" stroke="var(--ot-vein)" strokeWidth="2.5" opacity=".85"><animate attributeName="d" dur={duration} repeatCount="indefinite" values={frames.map(frame => frame.outline).join(";")} /></path>}
      <path d={frames[0]!.fine} fill="none" stroke="var(--ot-surface)" strokeWidth=".6" opacity=".16"><animate attributeName="d" dur={duration} repeatCount="indefinite" values={frames.map(frame => frame.fine).join(";")} /></path>
      <path d={frames[0]!.grain} fill="none" stroke="var(--ot-surface)" strokeWidth=".6" opacity=".15"><animate attributeName="d" dur={duration} repeatCount="indefinite" values={frames.map(frame => frame.grain).join(";")} /></path>
    </g>)}
  </svg>;
});
