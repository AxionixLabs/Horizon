import { makeLayer } from "../render/canvas.js";
import { SYSTEM_STYLES } from "../model/config.js";
import { orbitalSpeed } from "../math/orbital-physics.js";
import type { GalaxyEffectDefinition } from "./types.js";

/** Choose an unoccupied interval; sparse systems do not invent a belt through a planet. */
export function beltOrbit(radii: readonly number[]) {
  let center = 0, spread = 0, distance = Infinity;
  for (let i = 1; i < radii.length; i++) {
    const lo = radii[i - 1]!, hi = radii[i]!, mid = (lo + hi) / 2;
    if (hi - lo < .1 || mid < .7 || Math.abs(mid - 1) >= distance) continue;
    center = mid; spread = Math.min(.022, (hi - lo) * .14); distance = Math.abs(mid - 1);
  }
  return { center, spread };
}

export const asteroidBelt: GalaxyEffectDefinition = {
  id: "asteroid-belt", layer: "background",
  appliesTo: id => id === "web" || id === "productivity",
  create(id, seed) {
    const stellarMass = (id === "web" ? SYSTEM_STYLES.web : SYSTEM_STYLES.productivity).stellarMass;
    const { image, context: c } = makeLayer(80, 40, 1);
    for (let i = 0; i < 19; i++) {
      const x = 4 + (i * 29 + seed % 13) % 72, y = 4 + (i * 17) % 32, size = 1.1 + i % 3 * .4;
      c.fillStyle = id === "web" ? i % 3 ? "#c29c6a" : "#8e6244" : i % 3 ? "#97aa8e" : "#95856d";
      c.beginPath(); c.moveTo(x - size, y); c.lineTo(x, y - size * .65); c.lineTo(x + size, y + .2); c.lineTo(x + .3, y + size); c.closePath(); c.fill();
    }
    const point = { x: 0, y: 0, depth: 0, perspective: 1 };
    let previous: readonly number[] | undefined, orbit = { center: 0, spread: 0 };
    return {
      render(frame) {
        if (previous !== frame.orbits) { previous = frame.orbits; orbit = beltOrbit(previous); }
        if (!orbit.center) return;
        const desired = frame.quality === "economy" ? 8 : 16, count = frame.takeBudget(desired);
        const c = frame.context, t = frame.reducedMotion ? 0 : frame.time;
        for (let i = 0; i < count; i++) {
          const slot = i * 16 / desired, radius = orbit.center + Math.sin(slot * 2.7 + seed) * orbit.spread;
          const angle = slot / 16 * Math.PI * 2 + Math.sin(slot * 1.9) * .04 + t * orbitalSpeed(radius, stellarMass);
          frame.projectOrbit(angle, radius, point);
          const size = frame.scale * point.perspective;
          c.globalAlpha = point.depth < 0 ? .27 : .64;
          c.drawImage(image, frame.star.x + point.x * frame.scale - 16 * size, frame.star.y + point.y * frame.scale - 5 * size, 32 * size, 10 * size);
        }
      },
      dispose() { image.width = 1; image.height = 1; previous = undefined; },
    };
  },
};
