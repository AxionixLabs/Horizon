import type { Point, RGB } from "../model/types.js";
import type { CosmicEvent } from "./event-director.js";

export type EffectLayer = "background" | "corona" | "foreground";
export interface EffectBody {
  readonly id: string; readonly material?: "verdant" | "mineral" | "barren";
  readonly ocean?: boolean; readonly hasLogo?: boolean; readonly spinPeriod?: number;
  readonly x: number; readonly y: number; readonly radius: number; readonly depth: number;
  readonly readyCount: number;
  readonly orbitAngle: number; readonly orbitRadius: number; readonly orbitSpeed: number;
  readonly magneticTilt: number; readonly hasRing?: boolean; readonly lightX?: number; readonly lightY?: number; readonly lightZ?: number;
}
export interface EffectFrame {
  readonly context: CanvasRenderingContext2D;
  readonly time: number;
  readonly delta: number;
  readonly reducedMotion: boolean;
  readonly quality: "normal" | "economy";
  readonly width: number;
  readonly height: number;
  readonly scale: number;
  readonly star: { readonly x: number; readonly y: number; readonly radius: number; readonly color: RGB };
  readonly bodies: readonly EffectBody[];
  readonly orbits: readonly number[];
  readonly events?: readonly CosmicEvent[];
  /** Relative to the star, before frame.scale; reuses the caller's point. */
  projectOrbit(angle: number, radius: number, result: Point): Point;
  /** Shared per-frame allowance. A storm/comet must claim its particles/segments. */
  takeBudget(count: number): number;
}
export interface GalaxyEffect {
  render(frame: EffectFrame): void;
  dispose?(): void;
}
export interface GalaxyEffectDefinition {
  readonly id: string;
  readonly layer: EffectLayer;
  appliesTo?(systemId: string): boolean;
  create(systemId: string, seed: number): GalaxyEffect;
}
