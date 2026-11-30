import { dot, planetShadow, smoothstep, type Vector3 } from "./celestial-light.js";
import type { RingProfile } from "../model/types.js";

interface RingPose { tilt: number; flatten: number; u: Vector3; v: Vector3; normal: Vector3 }

// One shared 96 KiB grid, independent of the number of planets and camera poses.
// Float64 preserves the existing ray geometry; negative Z denotes outside the globe.
const samples = new Float64Array(64 * 64 * 3);
for (let y = 0; y < 64; y++) for (let x = 0; x < 64; x++) {
  const i = (y * 64 + x) * 3, px = (x + .5 - 32) / 32, py = (y + .5 - 32) / 32;
  const r2 = px * px + py * py;
  samples[i] = px; samples[i + 1] = py; samples[i + 2] = r2 < 1 ? Math.sqrt(1 - r2) : -1;
}

/** Same rays, penumbra and ring gaps; no per-pixel trigonometry or allocations. */
export function fillRingShadowMasks(ring: Uint8ClampedArray, surface: Uint8ClampedArray, pose: RingPose,
  light: Vector3, inner: number, outer: number, style: RingProfile["style"]) {
  const incidence = dot(pose.normal, light);
  const ringLight = { x: dot(pose.u, light), y: dot(pose.v, light), z: incidence };
  const angle = Math.atan2(pose.u.y, pose.u.x) - pose.tilt;
  const turn = Math.atan2(Math.sin(angle) / (pose.flatten || 1e-6), Math.cos(angle));
  const cos = Math.cos(turn), sin = Math.sin(turn), point = { x: 0, y: 0, z: 0 };
  const hasGap = style === "double" || style === "dust";
  const gapInner = inner + (outer - inner) * (style === "double" ? .28 : .46);
  const gapOuter = inner + (outer - inner) * (style === "double" ? .77 : .56);
  const intersects = Math.abs(incidence) >= .025;
  for (let pixel = 0; pixel < 64 * 64; pixel++) {
    const j = pixel * 3, i = pixel * 4, px = samples[j]!, py = samples[j + 1]!, pz = samples[j + 2]!;
    const rx = px * 2.45, ry = py * 2.45;
    point.x = rx * cos + ry * sin; point.y = ry * cos - rx * sin;
    ring[i] = 4; ring[i + 1] = 9; ring[i + 2] = 17;
    ring[i + 3] = Math.round(planetShadow(point, ringLight) * .82 * 255);
    let shade = 0;
    if (pz >= 0 && intersects) {
      const t = -(pose.normal.x * px + pose.normal.y * py + pose.normal.z * pz) / incidence;
      if (t > .015) {
        const radius = Math.hypot(px + light.x * t, py + light.y * t, pz + light.z * t);
        shade = smoothstep(inner - .07, inner + .07, radius) * (1 - smoothstep(outer - .07, outer + .07, radius));
        if (hasGap) shade -= smoothstep(gapInner - .07, gapInner + .07, radius) * (1 - smoothstep(gapOuter - .07, gapOuter + .07, radius));
      }
    }
    surface[i] = 3; surface[i + 1] = 8; surface[i + 2] = 15;
    surface[i + 3] = Math.round(Math.max(0, shade) * .48 * 255);
  }
}
