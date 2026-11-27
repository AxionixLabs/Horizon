import { PLATFORM_DEFINITIONS, type TargetPlatformId } from "../../../src/release-testing/catalog.js";
import type { SoftwareTarget, WorkflowBoard } from "../../../src/release-testing/types.js";
import { movedIds } from "../testing/board-model.js";
import { createClientUuid } from "../../shared/client-id.js";
import type { ProjectBusiness } from "../../../src/release-testing/project-business.js";

/** Sorting a filtered business preserves every hidden project's position. */
export function reorderBusinessProjects(board: WorkflowBoard, business: ProjectBusiness | "", source: string, destination: string): string[] | undefined {
  const visible = board.projects.filter(project => !business || project.business === business).map(project => project.id);
  const reordered = movedIds(visible, source, destination);
  if (!reordered) return;
  const members = new Set(visible);
  let index = 0;
  return board.projects.map(project => members.has(project.id) ? reordered[index++]! : project.id);
}

export function projectTargets(board: WorkflowBoard, projectId: string) {
  const project = board.projects.find(project => project.id === projectId);
  if (!project) return [];
  const ids = new Set(project.targets);
  const names = new Set([project.name, ...board.targets.filter(target => ids.has(target.id)).map(target => target.name)]);
  return board.targets.filter(target => ids.has(target.id) || names.has(target.name));
}

/** Keep other projects in their existing slots, including disabled targets. */
export function reorderTargets(board: WorkflowBoard, projectId: string, source: string, destination: string): SoftwareTarget[] | undefined {
  const targets = projectTargets(board, projectId);
  const ids = movedIds(targets.map(target => target.id), source, destination);
  if (!ids) return;
  const order = ids.map(id => targets.find(target => target.id === id)!);
  let index = 0;
  const members = new Set(ids);
  return board.targets.map(target => members.has(target.id) ? order[index++]! : target);
}

export function appendTarget(board: WorkflowBoard, name: string, platform: TargetPlatformId, projectId?: string): SoftwareTarget[] {
  const project = projectId ? board.projects.find(item => item.id === projectId) : board.projects.find(item => item.name.toLocaleLowerCase() === name.trim().toLocaleLowerCase());
  if (projectId && !project) throw new Error("项目不存在，请刷新后重试");
  const definition = PLATFORM_DEFINITIONS.find(item => item.id === platform);
  // Renaming a project does not rename the targets' storage group.
  const storageName = (project && projectTargets(board, project.id)[0]?.name) || project?.name || name.trim();
  if (!storageName || !definition) throw new Error("请输入项目名称并选择平台");
  if (board.targets.some(target => target.name === storageName && target.platform === platform)) throw new Error("该项目已包含此平台");
  return [...board.targets, { id: `${definition.kind}-${platform}-${createClientUuid()}`, name: storageName, kind: definition.kind, platform, enabled: true }];
}

export interface Crop { x: number; y: number; width: number; height: number }
export const initialCrop = (): Crop => ({ x: .1, y: .1, width: .8, height: .8 });
export function moveCrop(crop: Crop, dx: number, dy: number, corner: string): Crop {
  const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
  if (!corner) return { ...crop, x: clamp(crop.x + dx, 0, 1 - crop.width), y: clamp(crop.y + dy, 0, 1 - crop.height) };
  const left = corner.includes("w") ? clamp(crop.x + dx, 0, crop.x + crop.width - .08) : crop.x;
  const top = corner.includes("n") ? clamp(crop.y + dy, 0, crop.y + crop.height - .08) : crop.y;
  const right = corner.includes("e") ? clamp(crop.x + crop.width + dx, left + .08, 1) : crop.x + crop.width;
  const bottom = corner.includes("s") ? clamp(crop.y + crop.height + dy, top + .08, 1) : crop.y + crop.height;
  return { x: left, y: top, width: right - left, height: bottom - top };
}
