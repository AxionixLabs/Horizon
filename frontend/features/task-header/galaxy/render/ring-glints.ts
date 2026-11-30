import { RING_LIMITS } from "./planet-rings.js";
import { envelope, variation } from "../effects/variation.js";
import type { CosmicEvent } from "../effects/event-director.js";
import type { Vector3 } from "../math/celestial-light.js";
import type { ringOrientation } from "../math/ring-orientation.js";
import type { RingProfile } from "../model/types.js";

export function ringGlintIntensity(age: number, duration: number, incidence: number, facing: number, seed: number, index: number) {
  const peak = .2 + variation(seed, index + 5) * .6;
  const pulse = Math.max(0, 1 - Math.abs(age / duration - peak) / .24);
  return envelope(age, duration) * pulse * pulse * Math.sqrt(Math.abs(incidence * facing));
}

export function paintRingGlints(c: CanvasRenderingContext2D, profile: RingProfile, x: number, y: number, r: number, pose: ReturnType<typeof ringOrientation>, light: Vector3, event: CosmicEvent, front: boolean, count: number) {
  const [inner, outer] = RING_LIMITS[profile.style];
  const incidence = pose.normal.x * light.x + pose.normal.y * light.y + pose.normal.z * light.z;
  c.save(); c.translate(x, y); c.rotate(pose.tilt);
  for (let i = 0; i < count; i++) {
    const index = i + (front ? 0 : 3), angle = variation(event.seed, index) * Math.PI + (front ? 0 : Math.PI) + event.age * .025;
    const radius = (inner + (outer - inner) * (.12 + variation(event.seed, index + 12) * .76)) * r;
    const px = Math.cos(angle) * radius, py = Math.sin(angle) * radius * pose.flatten;
    if ((Math.sin(angle) >= 0) !== front) continue;
    // The shadowed arc cannot sparkle through the planet's own shadow.
    const rayX = pose.u.x * Math.cos(angle) + pose.v.x * Math.sin(angle), rayY = pose.u.y * Math.cos(angle) + pose.v.y * Math.sin(angle), rayZ = pose.u.z * Math.cos(angle) + pose.v.z * Math.sin(angle);
    if ((rayX * light.x + rayY * light.y + rayZ * light.z) < -.88) continue;
    const alpha = ringGlintIntensity(event.age, event.duration, incidence, pose.normal.z, event.seed, index);
    if (alpha < .015) continue;
    c.globalAlpha = alpha * .9; c.strokeStyle = "#edf8ff"; c.lineWidth = .7;
    const size = Math.max(1, Math.min(2.8, r * .12));
    c.beginPath(); c.moveTo(px - size, py); c.lineTo(px + size, py); c.moveTo(px, py - size); c.lineTo(px, py + size); c.stroke();
  }
  c.restore();
}
