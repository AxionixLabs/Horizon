import type { ProjectBusiness } from "./project-business.js";

export type PlanetRgb = readonly [number, number, number];
export interface ProjectPlanetAppearance {
  readonly id: string;
  readonly material: "frost" | "ocean" | "basalt" | "metal" | "copper" | "opal" | "ivory";
  readonly light: string; readonly dark: string; readonly atmosphere: PlanetRgb;
  readonly rim: number; readonly seed: number;
}
export interface ProjectPlanetRing {
  readonly key: string;
  readonly style: "ice" | "dust" | "rubble" | "double" | "silk";
  readonly tilt: number; readonly flatten: number; readonly color: PlanetRgb; readonly seed: number;
}
/** Stored in the project's JSON record, independent of list order and scene instances. */
export interface ProjectPlanetConfiguration {
  readonly seed: number;
  readonly orbitRadius: number;
  readonly orbitAngle: number;
  readonly size: number;
  readonly spinPeriod: number;
  readonly texture: number;
  readonly color: string;
  readonly appearance: ProjectPlanetAppearance;
  readonly ring: ProjectPlanetRing | null;
}
export interface PlanetProject { readonly id: string; readonly business: ProjectBusiness; readonly planet?: ProjectPlanetConfiguration }

export function planetSeed(id: string): number {
  let hash = 2166136261;
  for (let i = 0; i < id.length; i++) hash = Math.imul(hash ^ id.charCodeAt(i), 16777619);
  return hash >>> 0;
}
function noise(seed: number, channel: number): number {
  let n = Math.imul(seed ^ Math.imul(channel + 1, 0x9e3779b9), 0x85ebca6b);
  n = Math.imul(n ^ n >>> 16, 0xc2b2ae35);
  return ((n ^ n >>> 13) >>> 0) / 4294967296;
}
function rgb(hue: number, saturation: number, lightness: number): PlanetRgb {
  const a = saturation * Math.min(lightness, 1 - lightness);
  const component = (n: number) => {
    const k = (n + hue / 30) % 12;
    return Math.round(255 * (lightness - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))));
  };
  return [component(0), component(8), component(4)];
}
const hex = (color: PlanetRgb) => "#" + color.map(value => value.toString(16).padStart(2, "0")).join("");
const sizeForOrbit = (radius: number) => Math.min(36, (4 + 6 * radius ** 1.5) * 1.6);
function occupiedOrbits(business: ProjectBusiness, projects: readonly PlanetProject[], excluding?: string): number[] {
  const occupied = projects.filter(project => project.id !== excluding && project.business === business && project.planet).map(project => project.planet!.orbitRadius);
  // The two immutable built-in module planets are not ordinary project records.
  return business === "productivity" ? [...occupied, .38, .5] : occupied;
}
function freeOrbit(occupied: readonly number[]): number {
  // Find a gap without moving existing bodies. No per-business slot table.
  for (let slot = 0; ; slot++) {
    const radius = Math.round((.5 + slot * .14) * 100) / 100;
    if (occupied.every(value => Math.abs(value - radius) > .1)) return radius;
  }
}

export function createProjectPlanet(id: string, business: ProjectBusiness, projects: readonly PlanetProject[]): ProjectPlanetConfiguration {
  const seed = planetSeed(id), radius = freeOrbit(occupiedOrbits(business, projects, id));
  const hue = (business === "web" ? 20 : business === "productivity" ? 130 : 195) + noise(seed, 1) * 50;
  const color = rgb(hue, .28 + noise(seed, 2) * .2, .5 + noise(seed, 3) * .16);
  const materials: ProjectPlanetAppearance["material"][] = ["frost", "ocean", "basalt", "metal", "copper", "opal", "ivory"];
  const material = materials[Math.floor(noise(seed, 4) * materials.length)]!;
  const styles: ProjectPlanetRing["style"][] = ["ice", "dust", "rubble", "double", "silk"];
  return {
    seed, orbitRadius: radius, orbitAngle: noise(seed, 5) * Math.PI * 2,
    size: sizeForOrbit(radius), spinPeriod: 74 + seed % 84, texture: seed % 20, color: hex(color),
    appearance: { id: `${id}:${material}`, material, light: hex(rgb(hue, .3, .73)), dark: hex(rgb(hue, .3, .16)),
      atmosphere: rgb(hue, .5, .76), rim: .25 + noise(seed, 6) * .4, seed },
    ring: noise(seed, 7) < .65 ? { key: `${id}:ring`, style: styles[Math.floor(noise(seed, 8) * styles.length)]!,
      tilt: (noise(seed, 9) - .5) * 2.4, flatten: .3 + noise(seed, 10) * .45, color: rgb(hue, .35, .72), seed } : null,
  };
}

/** A business move retains the planet's identity; only a conflicting orbit is reassigned. */
export function moveProjectPlanet(project: PlanetProject, business: ProjectBusiness, projects: readonly PlanetProject[]): ProjectPlanetConfiguration {
  if (!project.planet) return createProjectPlanet(project.id, business, projects);
  const occupied = occupiedOrbits(business, projects, project.id);
  if (occupied.every(radius => Math.abs(radius - project.planet!.orbitRadius) > .1)) return project.planet;
  const orbitRadius = freeOrbit(occupied);
  return { ...project.planet, orbitRadius, size: Math.max(6, Math.min(36, project.planet.size * sizeForOrbit(orbitRadius) / sizeForOrbit(project.planet.orbitRadius))) };
}

export class ProjectPlanetValidationError extends Error {}
function record(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new ProjectPlanetValidationError(`${label}格式无效`);
  return value as Record<string, unknown>;
}
function number(value: unknown, label: string, min: number, max: number, integer = false): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max || integer && !Number.isInteger(value)) throw new ProjectPlanetValidationError(`${label}须在 ${min}–${max} 之间${integer ? "，且为整数" : ""}`);
  return value;
}
function color(value: unknown, label: string): string {
  if (typeof value !== "string" || !/^#[\da-f]{6}$/i.test(value)) throw new ProjectPlanetValidationError(`${label}格式无效`);
  return value.toLowerCase();
}
function channels(value: unknown, label: string): PlanetRgb {
  if (!Array.isArray(value) || value.length !== 3) throw new ProjectPlanetValidationError(`${label}格式无效`);
  return [number(value[0], label, 0, 255, true), number(value[1], label, 0, 255, true), number(value[2], label, 0, 255, true)];
}
function choice<T extends string>(value: unknown, options: readonly T[], label: string): T {
  if (typeof value !== "string" || !options.includes(value as T)) throw new ProjectPlanetValidationError(`${label}无效`);
  return value as T;
}

/** Validate saved customization at the domain boundary; IDs are owned by the project. */
export function validateProjectPlanet(value: unknown, projectId: string, business: ProjectBusiness, projects: readonly PlanetProject[]): ProjectPlanetConfiguration {
  const config = record(value, "个性配置"), appearance = record(config.appearance, "外观");
  const orbitRadius = number(config.orbitRadius, "轨道距离", .5, 4);
  if (occupiedOrbits(business, projects, projectId).some(radius => Math.abs(radius - orbitRadius) < .1 + 1e-9)) throw new ProjectPlanetValidationError("轨道距离与其他星体过近，请至少间隔 0.11");
  const material = choice(appearance.material, ["frost", "ocean", "basalt", "metal", "copper", "opal", "ivory"] as const, "表面材质");
  const ring = config.ring === null ? null : record(config.ring, "星环");
  return {
    seed: number(config.seed, "视觉种子", 0, 4294967295, true), orbitRadius,
    orbitAngle: number(config.orbitAngle, "初始方位", 0, Math.PI * 2), size: number(config.size, "星体大小", 6, 36),
    spinPeriod: number(config.spinPeriod, "自转周期", 20, 600), texture: number(config.texture, "表面纹理", 0, 19, true), color: color(config.color, "星体颜色"),
    appearance: { id: `${projectId}:${material}`, material, light: color(appearance.light, "亮部颜色"), dark: color(appearance.dark, "暗部颜色"),
      atmosphere: channels(appearance.atmosphere, "大气颜色"), rim: number(appearance.rim, "大气强度", 0, 1), seed: number(appearance.seed, "外观种子", 0, 4294967295, true) },
    ring: ring ? { key: `${projectId}:ring`, style: choice(ring.style, ["ice", "dust", "rubble", "double", "silk"] as const, "星环样式"),
      tilt: number(ring.tilt, "星环倾角", -Math.PI, Math.PI), flatten: number(ring.flatten, "星环宽高比", .2, 1),
      color: channels(ring.color, "星环颜色"), seed: number(ring.seed, "星环种子", 0, 4294967295, true) } : null,
  };
}
