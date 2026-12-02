import type { HeaderModel, HeaderSceneProps } from "../../contracts.js";
import type { GalaxyEffectDefinition } from "../effects/types.js";
import type { BodyAppearance } from "./body-appearance.js";

export type BusinessId = HeaderModel["businesses"][number]["id"];
export type Selection = HeaderSceneProps["scope"];
export type RGB = readonly [number, number, number];
export interface Point { x: number; y: number; depth: number; perspective: number }
export interface Quaternion { x: number; y: number; z: number; w: number }
export interface Orientation extends Quaternion { zoom: number }
export interface Layout { x: number; y: number; scale: number; alpha: number; depth: number; parallax: number }
export type NodeAction = { kind: "project"; projectId: string } | { kind: "module"; moduleId: string } | { kind: "external"; url: string };
export interface RingProfile {
  readonly key: string;
  readonly style: "ice" | "dust" | "rubble" | "double" | "silk";
  readonly tilt: number;
  readonly flatten: number;
  readonly color: RGB;
  readonly seed: number;
}
export interface Planet {
  readonly id: string;
  readonly label: string;
  readonly application?: HeaderModel["projects"][number]["application"];
  readonly action: NodeAction;
  readonly available: boolean;
  readonly radius: number;
  readonly angle: number;
  readonly size: number;
  readonly speed: number;
  readonly spinPeriod: number;
  readonly texture: number;
  readonly material?: "verdant" | "mineral" | "barren";
  readonly logoUrl?: string;
  readonly appearance?: BodyAppearance;
  readonly ring?: RingProfile;
  readonly taskCount: number;
  readonly readyCount: number;
  readonly blockedCount: number;
  readonly pausedCount: number;
  readonly attentionCount: number;
  readonly color: string;
  readonly mark: string;
}
export interface StarSystem {
  readonly id: BusinessId;
  readonly name: string;
  readonly color: RGB;
  readonly radius: number;
  readonly tilt: number;
  readonly flatten: number;
  readonly perspective: number;
  readonly rings: readonly number[];
  readonly planets: readonly Planet[];
}
export interface EngineInput extends Pick<HeaderSceneProps, "model" | "scope"> {
  readonly entries: HeaderSceneProps["navigation"]["entries"];
}
export interface Activity { active: boolean; reducedMotion: boolean; paused: boolean }
export interface EngineCallbacks {
  openExternal?(url: string): void;
  showModuleAccess?(moduleId: string, anchor: HTMLElement): void;
  openProjectAttention?(projectId: string, anchor: HTMLElement): void;
  selectScope(scope: Selection): void;
  openModule(id: string): boolean;
  onReady?(): void;
  onError(): void;
}
export interface GalaxyEngine {
  update(input: EngineInput): void;
  setActivity(activity: Activity): void;
  setEffects(effects: readonly GalaxyEffectDefinition[]): void;
  reset(): void;
  dispose(): void;
}
