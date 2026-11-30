import type { BusinessId, RGB } from "./types.js";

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
export const SYSTEM_THEMES: Record<BusinessId,SystemTheme> = { app: ice, web: ember, productivity: mineral };
