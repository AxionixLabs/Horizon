import type { Orientation, Quaternion } from "../model/types.js";
export const neutralOrientation = (): Orientation => ({ x: 0, y: 0, z: 0, w: 1, zoom: 1 });
export const ZOOM_LIMITS = { min: .65, max: 1.35 } as const;
export function normalizeOrientation(value: Orientation): Orientation {
  const length = Math.hypot(value.x, value.y, value.z, value.w);
  const q = Number.isFinite(length) && length > 1e-9 ? { x: value.x / length, y: value.y / length, z: value.z / length, w: value.w / length } : neutralOrientation();
  return { ...q, zoom: Math.max(ZOOM_LIMITS.min, Math.min(ZOOM_LIMITS.max, Number.isFinite(value.zoom) ? value.zoom : 1)) };
}
export function multiply(a: Quaternion, b: Quaternion): Quaternion {
  return { x: a.w*b.x+a.x*b.w+a.y*b.z-a.z*b.y, y: a.w*b.y-a.x*b.z+a.y*b.w+a.z*b.x,
    z: a.w*b.z+a.x*b.y-a.y*b.x+a.z*b.w, w: a.w*b.w-a.x*b.x-a.y*b.y-a.z*b.z };
}
export function axisAngle(x: number, y: number, z: number, angle: number): Quaternion {
  const length = Math.hypot(x, y, z); if (length < 1e-9) return neutralOrientation();
  const s = Math.sin(angle / 2) / length; return { x: x*s, y: y*s, z: z*s, w: Math.cos(angle / 2) };
}
export function rotateVector(q: Quaternion, x: number, y: number, z: number) {
  const tx = 2*(q.y*z-q.z*y), ty = 2*(q.z*x-q.x*z), tz = 2*(q.x*y-q.y*x);
  return { x: x+q.w*tx+q.y*tz-q.z*ty, y: y+q.w*ty+q.z*tx-q.x*tz, z: z+q.w*tz+q.x*ty-q.y*tx };
}
export function turn(start: Orientation, delta: Quaternion): Orientation { return normalizeOrientation({ ...multiply(delta, start), zoom: start.zoom }); }
export function relativeRotation(from: Quaternion, to: Quaternion): Quaternion {
  return multiply(to, { x: -from.x, y: -from.y, z: -from.z, w: from.w });
}
export function interpolate(from: Orientation, to: Orientation, t: number): Orientation {
  let dot = from.x*to.x+from.y*to.y+from.z*to.z+from.w*to.w;
  const sign = dot < 0 ? -1 : 1; dot = Math.min(1, Math.abs(dot));
  const angle = Math.acos(dot), sin = Math.sin(angle);
  const a = sin < .001 ? 1-t : Math.sin((1-t)*angle)/sin, b = (sin < .001 ? t : Math.sin(t*angle)/sin)*sign;
  return normalizeOrientation({ x: from.x*a+to.x*b, y: from.y*a+to.y*b, z: from.z*a+to.z*b, w: from.w*a+to.w*b, zoom: from.zoom+(to.zoom-from.zoom)*t });
}
export function orientationDistance(a: Orientation, b: Orientation) {
  return 1-Math.min(1, Math.abs(a.x*b.x+a.y*b.y+a.z*b.z+a.w*b.w)) + Math.abs(a.zoom-b.zoom);
}
/** Screen-space rotation; no poles, elevation limits or Euler accumulation. */
export function dragOrientation(start: Orientation, dx: number, dy: number, roll = false): Orientation {
  return turn(start, roll ? axisAngle(0, 0, 1, dx*.006) : axisAngle(-dy, dx, 0, Math.hypot(dx, dy)*.006));
}
export interface Trackball { x: number; y: number; radius: number }
export function trackballRotation(start: Orientation, fromX: number, fromY: number, toX: number, toY: number, ball: Trackball): Orientation {
  const point = (px: number, py: number) => {
    const x = (px-ball.x)/ball.radius, y = (py-ball.y)/ball.radius, d = Math.hypot(x, y);
    const z = d < Math.SQRT1_2 ? Math.sqrt(1-d*d) : .5/d, length = Math.hypot(x,y,z);
    return { x: x/length, y: y/length, z: z/length };
  };
  const a = point(fromX, fromY), b = point(toX, toY);
  return turn(start, normalizeOrientation({ x: a.y*b.z-a.z*b.y, y: a.z*b.x-a.x*b.z, z: a.x*b.y-a.y*b.x, w: 1+a.x*b.x+a.y*b.y+a.z*b.z, zoom: 1 }));
}
