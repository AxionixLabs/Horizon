import { envelope, variation } from "./variation.js";
import type { EffectBody } from "./types.js";

/** Specular half-vector: glint follows the illuminant and viewer, never a random screen spot. */
export function oceanGlint(body: EffectBody, time: number) {
  const lx = body.lightX ?? -1, ly = body.lightY ?? 0, lz = body.lightZ ?? 0;
  const length = Math.hypot(lx, ly, lz + 1);
  if (length < .01 || lz < -.88) return { x: 0, y: 0, opacity: 0 };
  const phase = time / (body.spinPeriod ?? 90) * Math.PI * 2 + body.orbitAngle;
  const water = .48 + .28 * Math.sin(phase * 2.1) + .12 * Math.sin(phase * 3.7 + 1.2);
  return { x: lx / length * .94, y: ly / length * .94, opacity: Math.min(.65, Math.max(0, (lz + .88) * water * .55)) };
}

/** Gather, develop a vortex, occasionally light its cloud, then disperse. */
export function cloudEvolution(age: number, duration: number, seed: number) {
  const progress = Math.max(0, Math.min(1, age / duration));
  const flashCenter = .52 + variation(seed, 0) * .15;
  const flashAge = (progress - flashCenter) * duration;
  return {
    density: envelope(age, duration, .28, .3),
    rotation: age * (.035 + variation(seed, 1) * .04),
    spread: .65 + Math.sin(progress * Math.PI) * .35,
    flash: variation(seed, 2) < .42 && flashAge > 0 && flashAge < 1.2 ? Math.sin(flashAge / 1.2 * Math.PI) ** 2 : 0,
  };
}
