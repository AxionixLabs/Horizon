import type { BusinessId, RGB, RingProfile } from "./types.js";

export interface SystemTheme {
  readonly family: "ice" | "ember" | "mineral";
  readonly core: readonly [string, string, string];
  readonly surfaceLight: RGB; readonly surfaceDark: RGB;
  readonly starScale: number; readonly surfaceSpeed: number;
  readonly orbitFront: number; readonly orbitBack: number; readonly orbitWidth: number;
  readonly cloud: RGB; readonly cloudStrength: number;
}
const ice: SystemTheme = { family: "ice", core: ["#f4fcff", "#b3ddf7", "#4b85b3"], surfaceLight: [220,247,255], surfaceDark: [41,92,132], starScale: 1, surfaceSpeed: .8, orbitFront: .33, orbitBack: .055, orbitWidth: .7, cloud: [94,154,196], cloudStrength: 1.12 };
const ember: SystemTheme = { family: "ember", core: ["#fff1c9", "#ef9e50", "#a13a24"], surfaceLight: [255,211,134], surfaceDark: [84,19,12], starScale: 1.48, surfaceSpeed: .5, orbitFront: .29, orbitBack: .07, orbitWidth: 1, cloud: [201,120,63], cloudStrength: 1.30 };
const mineral: SystemTheme = { family: "mineral", core: ["#fffce0", "#e2d2a1", "#8e9476"], surfaceLight: [251,249,196], surfaceDark: [65,79,62], starScale: .94, surfaceSpeed: 1.1, orbitFront: .27, orbitBack: .065, orbitWidth: .85, cloud: [65,155,129], cloudStrength: 1.24 };
export const SYSTEM_THEMES: Record<BusinessId,SystemTheme> = { app: ice, web: ember, productivity: mineral, ai: ice, community: mineral };
export const PLANET_COLORS: Partial<Record<BusinessId,readonly string[]>> = {
  web: ["#bf7951", "#caa774", "#8b593b", "#bba08b"],
  productivity: ["#719980", "#99a68b", "#b9b28e", "#597a71", "#99836a", "#72998e"],
};

/** Several rings per system, with radial gaps, material and obliquity independent of orbit order. */
export function ringProfile(business: BusinessId, slot: number): RingProfile | undefined {
  const plans: Partial<Record<BusinessId, readonly (readonly [number, RingProfile["style"], number, number, RGB])[]>> = {
    app: [[0,"ice",-.64,.35,[173,219,244]], [2,"silk",.88,.61,[198,221,240]], [3,"dust",-.26,.42,[151,193,220]], [5,"double",-1.08,.66,[207,232,238]]],
    web: [[0,"rubble",.62,.46,[189,136,88]], [1,"double",-.57,.58,[246,200,133]], [2,"dust",.12,.32,[224,172,103]]],
    productivity: [[0,"silk",-.18,.46,[137,190,165]], [2,"ice",1.15,.72,[208,209,168]], [4,"rubble",-.95,.41,[166,153,116]], [5,"double",.36,.57,[109,177,162]]],
  };
  const preset = plans[business]?.find(([index]) => index === slot);
  if (!preset) return undefined;
  const [,style,tilt,flatten,color] = preset;
  return { key: `${business}:${slot}:${style}`, style, tilt, flatten, color, seed: 73+slot*47 };
}
