import { createProjection, sampleProjection } from "./geometry.js";
import { ringOrientation } from "./ring-orientation.js";
import type { Orientation, StarSystem } from "../model/types.js";
import { PLANET_EFFECT_EXTENT } from "../model/config.js";

interface Viewport { x: number; y: number; scale: number; width: number; height: number }
/** Dolly back just enough to fit the entire orbit at every phase; never move its star. */
export function cameraZoom(system: StarSystem, orientation: Orientation, viewport: Viewport, samples = new Float64Array(96 * 3)) {
  sampleProjection(createProjection(system, orientation), samples);
  let left = 0, right = 0, top = 0, bottom = 0;
  for (const planet of system.planets) {
    const ring = ringOrientation(planet.ring, orientation), c = Math.cos(ring.tilt), s = Math.sin(ring.tilt);
    const padX = planet.size * Math.max(PLANET_EFFECT_EXTENT, planet.ring ? 2.2 * Math.hypot(c, ring.flatten * s) : 1);
    const padY = planet.size * Math.max(PLANET_EFFECT_EXTENT, planet.ring ? 2.2 * Math.hypot(s, ring.flatten * c) : 1);
    for (let i = 0; i < samples.length; i += 3) {
      const x = samples[i]! * planet.radius * viewport.scale, y = samples[i + 1]! * planet.radius * viewport.scale;
      const ex = padX * viewport.scale * samples[i + 2]!, ey = padY * viewport.scale * samples[i + 2]!;
      left = Math.max(left, ex - x); right = Math.max(right, x + ex);
      top = Math.max(top, ey - y); bottom = Math.max(bottom, y + ey);
    }
  }
  const fit = (available: number, extent: number) => extent > 0 ? Math.max(0, available - 10) / extent : 1;
  return Math.min(orientation.zoom, fit(viewport.x, left), fit(viewport.width - viewport.x, right), fit(viewport.y, top), fit(viewport.height - viewport.y, bottom));
}
