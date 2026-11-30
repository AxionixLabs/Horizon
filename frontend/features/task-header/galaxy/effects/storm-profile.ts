import type { RGB } from "../model/types.js";

export const STORM_CADENCE = { active: [7,10], rest: [5,8], charge: .6, fade: 1, travel: 1.05 } as const;

export interface StormProfile {
  readonly kind: "filaments" | "fan" | "braid";
  readonly color: RGB; readonly hot: RGB;
  readonly spread: number; readonly tempo: number;
  readonly aurora: readonly [RGB, RGB, RGB];
  readonly curtainHeight: number; readonly curtainWidth: number; readonly breaks: number;
}
const filaments: StormProfile = { kind: "filaments", color:[122,201,255], hot:[225,249,255], spread:.82, tempo:1.3,
  aurora:[[191,255,227],[69,236,196],[142,158,248]], curtainHeight:15, curtainWidth:2, breaks:0 };
const fan: StormProfile = { kind: "fan", color:[244,164,85], hot:[255,242,200], spread:1.42, tempo:.7,
  aurora:[[224,236,255],[133,167,252],[217,132,220]], curtainHeight:8, curtainWidth:3.6, breaks:7 };
const braid: StormProfile = { kind: "braid", color:[177,217,138], hot:[251,253,211], spread:1.08, tempo:1,
  aurora:[[247,255,191],[155,235,153],[98,195,205]], curtainHeight:12, curtainWidth:2.8, breaks:11 };
export function stormProfile(systemId: string) { return systemId === "web" ? fan : systemId === "productivity" || systemId === "community" ? braid : filaments; }

/** Continuous, seeded fluctuations at different frequencies; no random frame-to-frame flicker. */
export function streamEnergy(time: number, seed: number, lane = 0) {
  const phase = (seed % 997) * .031 + lane * 2.17;
  return .25 + .75 * (.5 + .26*Math.sin(time*1.37+phase) + .16*Math.sin(time*2.13-phase*.7) + .08*Math.sin(time*.43+phase*1.3));
}
