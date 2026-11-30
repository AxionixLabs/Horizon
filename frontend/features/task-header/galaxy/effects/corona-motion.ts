import { CORONA_RADIUS, CORONA_SAMPLES } from "./corona-profile.js";
import type { CoronaProfile } from "./corona-profile.js";
import { envelope, variation } from "./variation.js";

export interface CoronaActivity { path: number; energy: number }
export interface CoronaStrand {
  readonly points: Float32Array;
  readonly widths: Float32Array;
  width: number;
  brightness: number;
  flow: number;
}
const TAU = Math.PI * 2;

/** Smooth random targets: both velocity and acceleration meet at every boundary. */
function drift(time: number, period: number, seed: number) {
  const position = time / period + variation(seed, 93), cell = Math.floor(position), t = position - cell;
  const mix = t * t * t * (t * (t * 6 - 15) + 10);
  return (variation(seed, cell) * (1 - mix) + variation(seed, cell + 1) * mix) * 2 - 1;
}

/** One local active region, 4–8 s long; successive starts are 20–40 s apart. */
export function sampleCoronaActivity(time: number, seed: number, count: number, result: CoronaActivity) {
  const cycle = Math.floor(time / 30), age = time - cycle * 30 - 10 - variation(seed, cycle * 3) * 10;
  result.path = Math.floor(variation(seed, cycle * 3 + 1) * count);
  result.energy = envelope(age, 4 + variation(seed, cycle * 3 + 2) * 4, .3, .45);
  return result;
}

/** Reused geometry, sampled from the host clock. No timers, accumulated drift or frame RNG. */
export function createCoronaMotion(profile: CoronaProfile, seed: number) {
  const arcs = profile.family === "magnetic-arcs", crown = profile.family === "crown";
  const activity = { path: 0, energy: 0 };
  const paths = profile.paths.map((path, index) => {
    const radii = new Float32Array(CORONA_SAMPLES + 1), angles = new Float32Array(CORONA_SAMPLES + 1);
    const anchors = new Float32Array(CORONA_SAMPLES + 1), widths = new Float32Array(CORONA_SAMPLES + 1);
    for (let i = 0; i <= CORONA_SAMPLES; i++) {
      const t = i / CORONA_SAMPLES;
      radii[i] = Math.hypot(path.points[i * 2]!, path.points[i * 2 + 1]!);
      angles[i] = Math.atan2(path.points[i * 2 + 1]!, path.points[i * 2]!);
      anchors[i] = arcs ? (i === 0 || i === CORONA_SAMPLES ? 0 : Math.sin(t * Math.PI) ** 1.4) : t ** 1.4;
      widths[i] = arcs ? .45 + .55 * Math.sin(t * Math.PI) : (1 - t) ** (crown ? .8 : 1.25);
    }
    const pathSeed = Math.floor(variation(seed, index + 110) * 0x7fffffff);
    return { path, radii, angles, anchors, seed: pathSeed,
      slowPeriod: 6 + variation(pathSeed, 70) * 8, pulsePeriod: 2 + variation(pathSeed, 71) * 2,
      phase: variation(pathSeed, 72) * TAU,
      strand: { points: new Float32Array(path.points.length), widths, width: path.width, brightness: 1, flow: 0 } satisfies CoronaStrand };
  });
  const strands = paths.map(path => path.strand);
  return {
    sample(time: number, flareEnergy = 0, flareSeed = 0, economy = false): readonly CoronaStrand[] {
      sampleCoronaActivity(time, seed, paths.length, activity);
      const flarePath = Math.floor(variation(flareSeed, 0) * paths.length), step = economy ? 2 : 1;
      for (let index = 0; index < paths.length; index++) {
        const data = paths[index]!, { strand, path, radii, angles, anchors, phase } = data;
        const energy = Math.max(index === activity.path ? activity.energy : 0, index === flarePath ? flareEnergy : 0);
        const slow = drift(time, data.slowPeriod, data.seed), bend = drift(time, data.slowPeriod * 1.17, data.seed + 37);
        const pulse = drift(time, data.pulsePeriod, data.seed + 83);
        const stretch = slow * (arcs ? .4 : .24) + energy * (arcs ? .32 : .18);
        const sway = bend * (arcs ? .12 : crown ? .27 : .18);
        strand.width = path.width * (1 + pulse * .2 + energy * .35);
        strand.brightness = .82 + pulse * .16 + energy * .25;
        strand.flow = (time * path.speed + phase / TAU) % 1;
        for (let i = 0; i <= CORONA_SAMPLES; i += step) {
          const t = i / CORONA_SAMPLES, anchor = anchors[i]!;
          // Both arc feet stay submerged. Open plumes deform increasingly toward their tips.
          if (anchor === 0) { strand.points[i * 2] = path.points[i * 2]!; strand.points[i * 2 + 1] = path.points[i * 2 + 1]!; continue; }
          const wave = Math.sin(t * (crown ? 5 : 3.5) - time * (arcs ? .9 : 1.6) + phase);
          const radius = radii[i]! + (radii[i]! - radii[0]!) * stretch + CORONA_RADIUS * .025 * wave * anchor;
          const angle = angles[i]! + (sway + wave * (crown ? .055 : .025)) * anchor;
          strand.points[i * 2] = Math.cos(angle) * radius;
          strand.points[i * 2 + 1] = Math.sin(angle) * radius;
        }
      }
      return strands;
    },
  };
}
