import { PLANET_COLORS, ringProfile } from "./system-themes.js";
import { bodyAppearance } from "./body-appearance.js";
import { MODULE_PLANETS, OUTER_ORBIT_GAP, PALETTE, PLANET_SCALE, SYSTEM_STYLES } from "./config.js";
import { orbitalSpeed } from "../math/orbital-physics.js";
import type { BusinessId, EngineInput, Planet, StarSystem } from "./types.js";

export function hashId(id: string): number {
  let hash = 2166136261;
  for (const character of id) hash = Math.imul(hash ^ character.charCodeAt(0), 16777619);
  return hash >>> 0;
}

/** Retains slots during live updates; source data is never mutated. */
export class GalaxyModel {
  private slots = new Map<BusinessId, Map<string, number>>();

  update({ model, entries }: EngineInput): StarSystem[] {
    const systems: StarSystem[] = [];
    for (const business of model.businesses) {
      const style = SYSTEM_STYLES[business.id];
      const members = model.projects.filter(project => project.business === business.id);
      const modules = business.id === "productivity" ? MODULE_PLANETS.flatMap(preset => {
        const entry = entries.find(item => item.id === preset.moduleId);
        return entry ? [{ preset, entry }] : [];
      }) : [];
      if (!members.length && !modules.length) continue;
      const slots = this.slots.get(business.id) ?? new Map<string, number>();
      this.slots.set(business.id, slots);
      const ids = new Set(members.map(member => member.id));
      for (const id of slots.keys()) if (!ids.has(id)) slots.delete(id);
      const occupied = new Set(slots.values());
      const outerRadius = Math.max(...style.slots.map(([, radius]) => radius));
      const planets: Planet[] = members.map(project => {
        let slot = slots.get(project.id);
        if (slot === undefined) {
          slot = 0;
          while (occupied.has(slot)) slot++;
          slots.set(project.id, slot); occupied.add(slot);
        }
        const extra = slot - style.slots.length;
        const [angle, radius] = style.slots[slot] ?? [extra * 2.399963 + .7, outerRadius + (extra + 1) * OUTER_ORBIT_GAP];
        const hash = project.visualIdentity?.seed ?? hashId(project.id);
        const count = (value: number | undefined) => Number.isSafeInteger(value) ? Math.max(0, Math.min(project.taskCount, value!)) : 0;
        return { id: `project:${project.id}`, label: project.name, action: { kind: "project", projectId: project.id }, available: true,
          angle, radius, size: (4 + 6 * Math.pow(radius, 1.5)) * PLANET_SCALE, speed: orbitalSpeed(radius, style.stellarMass),
          spinPeriod: 74 + hash % 84, texture: hash % 20, taskCount: project.taskCount,
          readyCount: count(project.readyCount), blockedCount: count(project.blockedCount), pausedCount: count(project.pausedCount),
          attentionCount: count(project.attentionCount),
          color: PLANET_COLORS[business.id]?.[slot % PLANET_COLORS[business.id]!.length] ?? PALETTE[hash % PALETTE.length]!, logoUrl: project.logoDataUrl || undefined,
          ring: ringProfile(business.id, slot), appearance: bodyAppearance(business.id, slot),
          mark: project.logoDataUrl ? "" : /\d+$/.test(project.name) ? String(Number(project.name.match(/\d+$/)![0])) : project.name.match(/^[a-z]/i)?.[0].toUpperCase() ?? "" };
      });
      for (const { preset, entry } of modules) {
        planets.push({ id: `module:${entry.id}`, label: entry.title, action: { kind: "module", moduleId: entry.id }, available: entry.available,
          angle: preset.angle, radius: preset.radius, size: preset.size * PLANET_SCALE, speed: orbitalSpeed(preset.radius, style.stellarMass),
          material: preset.material, texture: 0, spinPeriod: preset.spinPeriod, taskCount: 0, readyCount: 0, blockedCount: 0, pausedCount: 0, attentionCount: 0, color: preset.color, mark: "" });
      }
      systems.push({ ...style, id: business.id, name: business.label, planets, rings: [...new Set(planets.map(planet => planet.radius))].sort((a, b) => a - b) });
    }
    const live = new Set(systems.map(system => system.id));
    for (const id of this.slots.keys()) if (!live.has(id)) this.slots.delete(id);
    return systems;
  }
  dispose() { this.slots.clear(); }
}
