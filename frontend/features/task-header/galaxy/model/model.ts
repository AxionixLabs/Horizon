import { MODULE_PLANETS, PLANET_SCALE, SYSTEM_STYLES } from "./config.js";
import { orbitalSpeed } from "../math/orbital-physics.js";
import type { EngineInput, Planet, StarSystem } from "./types.js";

export function hashId(id: string): number {
  let hash = 2166136261;
  for (const character of id) hash = Math.imul(hash ^ character.charCodeAt(0), 16777619);
  return hash >>> 0;
}

/** Project-owned configuration is the only source of ordinary planet geometry. */
export class GalaxyModel {
  update({ model, entries }: EngineInput): StarSystem[] {
    const systems: StarSystem[] = [];
    for (const business of model.businesses) {
      const style = SYSTEM_STYLES[business.id];
      // Catalog writes enforce capacity; adding a module must never hide saved projects.
      const members = model.projects.filter(project => project.business === business.id && project.planet);
      const modules = MODULE_PLANETS.filter(preset => preset.business === business.id).flatMap(preset => {
        const entry = entries.find(item => item.id === preset.moduleId);
        return entry ? [{ preset, entry }] : [];
      });
      if (!members.length && !modules.length) continue;
      const planets: Planet[] = members.map(project => {
        const config = project.planet!, radius = config.orbitRadius;
        const count = (value: number | undefined) => Number.isSafeInteger(value) ? Math.max(0, Math.min(project.taskCount, value!)) : 0;
        const external = project.business === "productivity";
        return { id: `project:${project.id}`, label: project.name, action: external ? { kind: "external", url: project.launchUrl ?? "" } : { kind: "project", projectId: project.id }, available: !external || Boolean(project.launchUrl),
          angle: config.orbitAngle, radius, size: config.size, speed: orbitalSpeed(radius, style.stellarMass),
          spinPeriod: config.spinPeriod, texture: config.texture, taskCount: project.taskCount,
          readyCount: count(project.readyCount), blockedCount: count(project.blockedCount), pausedCount: count(project.pausedCount),
          attentionCount: count(project.attentionCount),
          color: config.color, logoUrl: project.logoDataUrl || undefined, application: project.application,
          ring: config.ring ?? undefined, appearance: config.appearance,
          mark: project.logoDataUrl ? "" : /\d+$/.test(project.name) ? String(Number(project.name.match(/\d+$/)![0])) : project.name.match(/^[a-z]/i)?.[0].toUpperCase() ?? "" };
      });
      for (const { preset, entry } of modules) {
        planets.push({ id: `module:${entry.id}`, label: entry.title, action: { kind: "module", moduleId: entry.id }, available: entry.available,
          application: model.moduleApplications?.[entry.id],
          angle: preset.angle, radius: preset.radius, size: preset.size * PLANET_SCALE, speed: orbitalSpeed(preset.radius, style.stellarMass),
          material: preset.material, texture: preset.texture, spinPeriod: preset.spinPeriod, taskCount: 0, readyCount: 0, blockedCount: 0, pausedCount: 0, attentionCount: 0, color: preset.color, mark: "" });
      }
      planets.sort((a, b) => a.radius - b.radius);
      systems.push({ ...style, id: business.id, name: business.label, planets, rings: [...new Set(planets.map(planet => planet.radius))].sort((a, b) => a - b) });
    }
    return systems;
  }
  dispose() {}
}
