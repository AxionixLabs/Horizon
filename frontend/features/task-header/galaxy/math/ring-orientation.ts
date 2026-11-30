import { createProjection } from "./geometry.js";
import type { Orientation, RingProfile } from "../model/types.js";

/** Pure ring-plane geometry, shared by camera fitting and canvas rendering. */
export function ringOrientation(profile: RingProfile | undefined, orientation: Orientation) {
  const plane = createProjection({ tilt: profile?.tilt ?? -.42, flatten: profile?.flatten ?? .31, perspective: 0, radius: 1 }, orientation);
  return { tilt: plane.planeTilt, flatten: plane.planeFlatten, u: plane.u, v: plane.v, normal: plane.normal };
}
