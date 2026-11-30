import type { createProjection } from "./geometry.js";

export interface Vector3 { x: number; y: number; z: number }
export const dot = (a: Vector3, b: Vector3) => a.x * b.x + a.y * b.y + a.z * b.z;
export const smoothstep = (a: number, b: number, x: number) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
export function stellarDirection(project: ReturnType<typeof createProjection>, angle: number, out: Vector3) {
  const c = Math.cos(angle), s = Math.sin(angle);
  out.x = -project.u.x * c - project.v.x * s;
  out.y = -project.u.y * c - project.v.y * s;
  out.z = -project.u.z * c - project.v.z * s;
  return out;
}
/** Ray from a ring grain toward the star intersects the unit planet only on its night side. */
export function planetShadow(point: Vector3, light: Vector3) {
  const along = dot(point, light), radius2 = dot(point, point);
  if (along >= 0) return 0;
  return 1 - smoothstep(.82, 1.12, Math.sqrt(Math.max(0, radius2 - along * along)));
}
/** Intersect a ray from the visible hemisphere with the physical ring plane. */
export function ringShadow(point: Vector3, light: Vector3, normal: Vector3, inner: number, outer: number) {
  const incidence = dot(normal, light);
  if (Math.abs(incidence) < .025) return 0;
  const t = -dot(normal, point) / incidence;
  if (t <= .015) return 0;
  const x = point.x + light.x * t, y = point.y + light.y * t, z = point.z + light.z * t;
  const r = Math.hypot(x, y, z);
  return smoothstep(inner - .07, inner + .07, r) * (1 - smoothstep(outer - .07, outer + .07, r));
}
/** Bounded buckets chosen at layout time, never in a moving frame. */
export function detailResolution(diameter: number, dpr: number) {
  const pixels = diameter * Math.max(1, Math.min(2, dpr));
  return pixels > 96 ? 256 : 128;
}
