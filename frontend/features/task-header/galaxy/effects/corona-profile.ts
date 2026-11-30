import type { RGB } from "../model/types.js";

export interface CoronaPath {
  readonly points: Float32Array;
  readonly width: number;
  readonly speed: number;
}
export interface CoronaProfile {
  readonly family: "streamers" | "magnetic-arcs" | "crown";
  readonly color: RGB;
  readonly rotation: number;
  readonly paths: readonly CoronaPath[];
}
export const CORONA_RADIUS = 32;
export const CORONA_SAMPLES = 40;

/** Paths are built once, with footpoints beneath the opaque stellar surface. */
export function coronaProfile(systemId: string, seed: number): CoronaProfile {
  const family = systemId === "web" ? "magnetic-arcs" : systemId === "productivity" || systemId === "community" ? "crown" : "streamers";
  const angles = family === "streamers" ? [-2.68, -1.73, -.78, -.35, .84, 1.47, 2.79]
    : family === "magnetic-arcs" ? [-2.18, -.37, 1.35, 2.65] : [-2.9, -2.4, -1.1, -.82, .44, 1.37, 2.33, 2.51, 2.7];
  const paths = angles.map((angle, index): CoronaPath => {
    const points = new Float32Array((CORONA_SAMPLES + 1) * 2);
    const variation = ((seed + index * 31) % 97) / 97;
    for (let i = 0; i <= CORONA_SAMPLES; i++) {
      const t = i / CORONA_SAMPLES;
      let radius: number, theta: number;
      if (family === "magnetic-arcs") {
        radius = .86 + (index === 0 ? 1.18 : .44 + variation * .48) * Math.sin(Math.PI * t) ** 1.4;
        theta = angle + (t - .5) * (.54 + variation * .46);
      } else if (family === "streamers") {
        radius = .91 + t * (index % 3 === 0 ? 2.65 : 1.05 + variation * 1.3);
        theta = angle + Math.sin(t * Math.PI) * .11;
      } else {
        radius = .9 + t * (.65 + variation * 1.43);
        theta = angle + .27 * t * t * (index % 2 ? 1 : -1);
      }
      points[i * 2] = Math.cos(theta) * radius * CORONA_RADIUS;
      points[i * 2 + 1] = Math.sin(theta) * radius * CORONA_RADIUS;
    }
    return { points, width: family === "magnetic-arcs" ? 1.3 + variation * .5 : family === "streamers" ? 1.1 : 1.2 + variation * .8,
      speed: family === "magnetic-arcs" ? .045 + variation * .023 : family === "streamers" ? .12 + variation * .07 : .07 + variation * .035 };
  });
  return { family, color: family === "magnetic-arcs" ? [255,156,75] : family === "streamers" ? [173,220,250] : [239,224,171],
    rotation: seed % 628 / 100, paths };
}
