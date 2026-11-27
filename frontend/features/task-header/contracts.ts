import type { ProjectBusiness } from "../../../src/release-testing/project-business.js";
import type { WorkspaceScope } from "../../shared/workspace-scope.js";

export interface HeaderProject {
  readonly id: string;
  readonly name: string;
  readonly business: ProjectBusiness;
  readonly logoDataUrl: string;
  readonly taskCount: number;
  readonly blockedCount: number;
  readonly pausedCount: number;
  readonly signals: readonly { readonly id: string; readonly status: "blocked" | "paused" | "normal" }[];
}

/** Display-only projection. Scenes never receive the board store or task mutations. */
export interface HeaderModel {
  readonly projects: readonly HeaderProject[];
  readonly businesses: readonly { readonly id: ProjectBusiness; readonly label: string; readonly projectIds: readonly string[]; readonly taskCount: number }[];
  readonly taskCount: number;
}

export interface HeaderNavigation {
  readonly entries: readonly { readonly id: string; readonly title: string; readonly available: boolean }[];
  openModule(id: string): boolean;
}

export interface HeaderSceneProps {
  readonly model: HeaderModel;
  readonly scope: WorkspaceScope;
  selectScope(scope: WorkspaceScope): void;
  readonly navigation: HeaderNavigation;
  /** False while folded, offscreen, on another page or in a background tab. */
  readonly active: boolean;
  readonly reducedMotion: boolean;
  readonly controlsHost: HTMLElement | null;
  /** Report asynchronous drawing/resource failures to the local boundary. */
  onError(): void;
}
