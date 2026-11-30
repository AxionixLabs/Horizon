import type { Layout, Orientation, Point, RGB, StarSystem } from "../model/types.js";
import { neutralOrientation, rotateVector } from "./quaternion.js";
import { SYSTEM_COMPOSITION } from "../model/config.js";

export const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));
export const rgba = (color: RGB, alpha: number) => `rgba(${color.join(",")},${alpha})`;
export function projectPoint(system: StarSystem, angle: number, radius: number, orientation?: Orientation): Point {
  return createProjection(system, orientation)(angle, radius, { x: 0, y: 0, depth: 0, perspective: 1 });
}
/** Reuse the destination and the orbit's rotation constants in the animation loop. */
export function createProjection(system: Pick<StarSystem, "tilt" | "flatten" | "perspective" | "radius">, orientation: Orientation = neutralOrientation()) {
  const cos = Math.cos(system.tilt), tiltSin = Math.sin(system.tilt);
  const baseDepth = Math.sqrt(1 - system.flatten ** 2);
  const u = rotateVector(orientation, cos, tiltSin, 0), v = rotateVector(orientation, -tiltSin * system.flatten, cos * system.flatten, baseDepth);
  const depthScale = Math.hypot(u.z, v.z), frontAngle = Math.atan2(-u.z, v.z);
  const project = (angle: number, radius: number, result: Point): Point => {
    const sin = Math.sin(angle), cos = Math.cos(angle), z = u.z * cos + v.z * sin;
    const perspective = 1 / (1 - z * system.perspective / baseDepth), size = system.radius * radius * perspective;
    result.x = (u.x * cos + v.x * sin) * size;
    result.y = (u.y * cos + v.y * sin) * size;
    result.depth = depthScale > .0001 ? z / depthScale : 0; result.perspective = perspective;
    return result;
  };
  const planeTilt = Math.atan2(u.y * Math.cos(frontAngle) + v.y * Math.sin(frontAngle), u.x * Math.cos(frontAngle) + v.x * Math.sin(frontAngle));
  const normal = { x: u.y * v.z - u.z * v.y, y: u.z * v.x - u.x * v.z, z: u.x * v.y - u.y * v.x };
  return Object.assign(project, { u, v, normal, frontAngle, depthScale, planeTilt, planeFlatten: normal.z });
}

/** Perspective depends on angle, not orbit radius. Reuse unit-orbit samples for every body. */
export function sampleProjection(project: ReturnType<typeof createProjection>, samples: Float64Array, start = 0, step = Math.PI * 2 / (samples.length / 3)) {
  const point: Point = { x: 0, y: 0, depth: 0, perspective: 1 };
  for (let offset = 0; offset < samples.length; offset += 3) {
    project(start + offset / 3 * step, 1, point);
    samples[offset] = point.x; samples[offset + 1] = point.y; samples[offset + 2] = point.perspective;
  }
  return samples;
}
export function systemLayout(system: StarSystem, width: number, height: number, hasCommunity: boolean): Layout {
  const mobile = width < 650, factor = Math.min(1.25, width / 1500);
  const composition = SYSTEM_COMPOSITION[system.id];
  const [x, y] = mobile ? composition.mobile : composition.desktop;
  const scale = mobile ? composition.mobile[2] * Math.min(1, width / 375) : 1.4 / composition.depth;
  const maximum = Math.max(1.32, ...system.rings);
  // Added projects receive outer slots without allowing the system to spill out.
  const fit = Math.min(1, 1.32 / maximum);
  return { x: width * x, y: height * (hasCommunity && mobile && system.id === "app" ? .50 : y), scale: scale * (mobile ? 1 : factor) * fit,
    alpha: composition.alpha, depth: composition.depth, parallax: composition.parallax };
}
