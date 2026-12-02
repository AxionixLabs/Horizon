import type { ProjectBusiness } from "../../../src/release-testing/project-business.js";
export { MODULE_PLANET_SLOTS } from "../../../src/release-testing/project-business.js";
import type { ProjectPlanetConfiguration } from "../../../src/release-testing/project-planet.js";
export type { ProjectPlanetAppearance } from "../../../src/release-testing/project-planet.js";
import type { WorkspaceScope } from "../../shared/workspace-scope.js";

/** Renderer-neutral identity. Materials, rings and motion remain scene concerns. */
export interface HeaderVisualIdentity {
  readonly version: 1;
  readonly seed: number;
}

export interface HeaderApplication {
  readonly ownerName: string;
  readonly recentTask?: { readonly title: string; readonly updatedAt: string };
}

export interface HeaderProject {
  readonly id: string;
  readonly name: string;
  readonly business: ProjectBusiness;
  readonly logoDataUrl: string;
  readonly taskCount: number;
  readonly blockedCount: number;
  readonly pausedCount: number;
  /** Counts are unique tasks, including tasks with different platform states. */
  readonly readyCount?: number;
  readonly attentionCount?: number;
  readonly visualIdentity?: HeaderVisualIdentity;
  readonly planet?: ProjectPlanetConfiguration;
  readonly launchUrl?: string;
  /** Read-only application hover content, never full task or directory records. */
  readonly application?: HeaderApplication;
  readonly signals: readonly { readonly id: string; readonly status: "blocked" | "paused" | "ready" | "normal" }[];
}

/** Display-only projection. Scenes never receive the board store or task mutations. */
export interface HeaderModel {
  readonly moduleApplications?: Readonly<Record<string, HeaderApplication>>;
  readonly blackHoleUrl?: string;
  readonly blackHoleName?: string;
  readonly supernovaUrl?: string;
  readonly supernovaName?: string;
  readonly projects: readonly HeaderProject[];
  readonly businesses: readonly { readonly id: ProjectBusiness; readonly label: string; readonly projectIds: readonly string[]; readonly taskCount: number }[];
  readonly taskCount: number;
}

export interface HeaderNavigation {
  readonly entries: readonly { readonly id: string; readonly title: string; readonly available: boolean }[];
  openModule(id: string): boolean;
  openExternal?(url: string): void;
  prepareModule?(id: string): Promise<void>;
}

export interface HeaderSceneProps {
  readonly model: HeaderModel;
  readonly scope: WorkspaceScope;
  selectScope(scope: WorkspaceScope): void;
  readonly navigation: HeaderNavigation;
  /** Display-only access feedback; the host owns confirmation and navigation. */
  showModuleAccess?(moduleId: string, anchor: HTMLElement): void;
  /** False while folded, offscreen, on another page or in a background tab. */
  readonly active: boolean;
  readonly reducedMotion: boolean;
  readonly controlsHost: HTMLElement | null;
  /** Host-owned size mode; the scene should fit its container in either mode. */
  readonly enlarged?: boolean;
  /** Read-only intent; the task workspace owns the queue and task navigation. */
  openProjectAttention?(projectId: string, anchor: HTMLElement): void;
  /** Hold the scene while its anchored queue is being read, independent of task status. */
  readonly interactionPaused?: boolean;
  /** Reveal the scene after its first usable frame, independently of decorative assets. */
  onReady(): void;
  /** Report asynchronous drawing/resource failures to the local boundary. */
  onError(): void;
}
