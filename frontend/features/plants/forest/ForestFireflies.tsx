import type { CSSProperties } from "react";
import { FIREFLIES, type FireflyDepth } from "./optical-depth.js";

/** 同一粒子的核心、晕光与位移共享局部坐标，深度由宿主实际绘制顺序表达。 */
export function ForestFireflies({ depth, intensity, glow }: { depth: FireflyDepth; intensity: number; glow: string }) {
  return <g className="plant-forest-fireflies" opacity={intensity} data-depth={depth}>
    {FIREFLIES.filter(light => light.depth === depth).map(light => <g key={light.id} transform={"translate(" + light.x + " " + light.y + ")"} opacity={light.strength}>
      <g className="forest-presence-particle" data-presence-kind="firefly" data-presence-x={light.x} data-presence-y={light.y}>
      <g className="plant-forest-light" style={{ animationDelay: light.delay + "s", animationDuration: light.duration + "s", "--drift-x": light.driftX + "px", "--drift-y": light.driftY + "px" } as CSSProperties}>
        <circle r={light.radius * 7.5} fill={glow}/>
        <circle r={light.radius * 1.8} fill="#f8df88" opacity=".2"/>
        <circle r={light.radius} fill="#fff2a8"/>
      </g>
      </g>
    </g>)}
  </g>;
}
