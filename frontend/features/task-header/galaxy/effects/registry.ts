import { PERFORMANCE } from "../model/config.js";
import { orbitalDust } from "./orbital-dust.js";
import { prominence } from "./prominence.js";
import { comet } from "./comet.js";
import { asteroidBelt } from "./asteroid-belt.js";
import { solarStorm } from "./solar-storm.js";
import { planetaryAurora } from "./aurora.js";
import { dustEvent } from "./dust-event.js";
import { planetWeather } from "./planet-weather.js";
import { beltCollision } from "./belt-collision.js";
import { probe } from "./probe.js";
import type { EffectFrame, EffectLayer, GalaxyEffect, GalaxyEffectDefinition } from "./types.js";

type Entry = { definition: GalaxyEffectDefinition; effect: GalaxyEffect };
const layers: readonly EffectLayer[] = ["background", "corona", "foreground"];
export const defaultEffects: readonly GalaxyEffectDefinition[] = [solarStorm, planetaryAurora, comet, probe, planetWeather, beltCollision, dustEvent, asteroidBelt, orbitalDust, prominence];
function release(entries: readonly Entry[]) {
  const errors: unknown[] = [];
  for (const entry of entries) { try { entry.effect.dispose?.(); } catch (error) { errors.push(error); } }
  if (errors.length) throw new AggregateError(errors, "Galaxy effect cleanup failed");
}

export function createEffectStack(definitions: readonly GalaxyEffectDefinition[], systemId: string, seed: number) {
  let entries: Entry[] = [], disposed = false, remaining = 0, prepared = false;
  const byLayer: Record<EffectLayer, Entry[]> = { background: [], corona: [], foreground: [] };
  let reusableFrame: EffectFrame | undefined;
  const takeBudget = (requested: number) => {
    const count = Math.min(remaining, Math.max(0, Math.floor(Number.isFinite(requested) ? requested : 0)));
    remaining -= count; return count;
  };
  const update = (definitions: readonly GalaxyEffectDefinition[]) => {
    if (disposed) return false;
    const ids = new Set<string>();
    for (const definition of definitions) {
      if (ids.has(definition.id)) throw new Error(`Duplicate galaxy effect: ${definition.id}`);
      ids.add(definition.id);
    }
    const applicable = definitions.filter(definition => definition.appliesTo?.(systemId) ?? true);
    if (applicable.length === entries.length && applicable.every((definition, index) => definition === entries[index]!.definition)) return false;
    const created: Entry[] = [], next: Entry[] = [];
    try {
      for (const definition of applicable) {
        let entry = entries.find(item => item.definition === definition);
        if (!entry) { entry = { definition, effect: definition.create(systemId, seed) }; created.push(entry); }
        next.push(entry);
      }
    } catch (error) { try { release(created); } catch { /* Preserve the initialization failure. */ } throw error; }
    const retired = entries.filter(entry => !next.includes(entry));
    entries = next;
    for (const layer of layers) byLayer[layer] = entries.filter(entry => entry.definition.layer === layer);
    release(retired);
    return true;
  };
  update(definitions);
  return {
    update,
    claim: takeBudget,
    get active() { return entries.length > 0; },
    begin(economy: boolean) { remaining = economy ? PERFORMANCE.maxEffectPrimitives / 2 : PERFORMANCE.maxEffectPrimitives; prepared = false; },
    render(layer: EffectLayer, frame: Omit<EffectFrame, "takeBudget">) {
      if (disposed || !byLayer[layer].length) return;
      if (!prepared) {
        reusableFrame = reusableFrame ? Object.assign(reusableFrame, frame) : { ...frame, takeBudget };
        prepared = true;
      }
      for (const entry of byLayer[layer]) {
        frame.context.save();
        try { entry.effect.render(reusableFrame!); } finally { frame.context.restore(); }
      }
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      const retired = entries; entries = [];
      for (const layer of layers) byLayer[layer] = [];
      reusableFrame = undefined;
      release(retired);
    },
  };
}
export type EffectStack = ReturnType<typeof createEffectStack>;
