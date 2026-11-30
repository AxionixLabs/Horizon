import { prominence } from "../../frontend/features/task-header/galaxy/effects/prominence.js";
import { coronaProfile } from "../../frontend/features/task-header/galaxy/effects/corona-profile.js";
import { createStellarSurface, surfaceSample, SURFACE_SIZE } from "../../frontend/features/task-header/galaxy/render/stellar-surface.js";
import { SYSTEM_THEMES } from "../../frontend/features/task-header/galaxy/model/system-themes.js";
import type { BusinessId } from "../../frontend/features/task-header/galaxy/model/types.js";
import type { EffectFrame } from "../../frontend/features/task-header/galaxy/effects/types.js";

const ids: BusinessId[] = ["app", "web", "productivity"];
const effects = ids.map(id => prominence.create(id, 913));
const surfaces = ids.map(id => createStellarSurface(SYSTEM_THEMES[id], coronaProfile(id, 913)));
const canvas = document.querySelector<HTMLCanvasElement>("#probe")!;
const c = canvas.getContext("2d", { willReadFrequently: true })!;
let draws = 0, remaining = 48;
for (const key of ["fill", "stroke", "drawImage"] as const) {
  const original = c[key];
  Object.defineProperty(c, key, { value: (...args: unknown[]) => { draws++; return Reflect.apply(original, c, args); } });
}
const frame: EffectFrame = {
  context: c, time: 0, delta: .016, reducedMotion: false, quality: "normal", width: 320, height: 280, scale: 1,
  star: { x: 160, y: 140, radius: 28, color: [180, 220, 240] }, bodies: [], orbits: [], events: [],
  projectOrbit: (_angle, _radius, result) => result,
  takeBudget(count) { const granted = Math.min(count, remaining); remaining -= granted; return granted; },
};
interface Options { economy?: boolean; reduced?: boolean; budget?: number; flare?: boolean }
function draw(id: BusinessId, time: number, options: Options = {}) {
  draws = 0; remaining = options.budget ?? 48;
  Object.assign(frame, { time, reducedMotion: Boolean(options.reduced), quality: options.economy ? "economy" : "normal",
    events: options.flare ? [{ kind: "flare", systemId: id, seed: 9, age: 3, duration: 6, startTime: time - 3, angle: 0 }] : [] });
  c.clearRect(0, 0, canvas.width, canvas.height); c.save(); effects[ids.indexOf(id)]!.render(frame); c.restore();
}
function sample(id: BusinessId, time: number, options: Options = {}) {
  draw(id, time, options);
  const data = c.getImageData(0, 0, canvas.width, canvas.height).data;
  let hash = 0, nonzero = 0, outer = 0;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3]) nonzero++;
    if (data[i + 3]! > 20 && Math.hypot(i / 4 % 320 - 160, Math.floor(i / 4 / 320) - 140) > 34) outer++;
    hash = Math.imul(hash ^ data[i]!, 31) ^ data[i + 1]! ^ data[i + 2]! ^ data[i + 3]!;
  }
  return { hash, nonzero, outer, draws, spent: (options.budget ?? 48) - remaining };
}
function gallery() {
  for (const id of ids) for (const time of [0, 4, 9]) {
    draw(id, time);
    const target = document.querySelector<HTMLCanvasElement>(`#${id}-${time}`)!, targetContext = target.getContext("2d")!;
    targetContext.clearRect(0, 0, 320, 280); targetContext.drawImage(canvas, 0, 0);
    const surface = surfaces[ids.indexOf(id)]!, at = surfaceSample(time * SYSTEM_THEMES[id].surfaceSpeed, false);
    targetContext.drawImage(surface, at.frame * SURFACE_SIZE, 0, SURFACE_SIZE, SURFACE_SIZE, 132, 112, 56, 56);
  }
}
function benchmark(economy: boolean) {
  const times: number[] = [];
  for (let i = 0; i < 360; i++) {
    const start = performance.now();
    for (const id of ids) draw(id, i / 60, { economy });
    if (i >= 60) times.push(performance.now() - start);
  }
  times.sort((a, b) => a - b);
  return { median: times[Math.floor(times.length / 2)]!, p95: times[Math.floor(times.length * .95)]! };
}
export const coronaGallery = { sample, gallery, benchmark, dispose() { for (const effect of effects) effect.dispose?.(); for (const surface of surfaces) surface.width = surface.height = 1; } };
declare global { interface Window { coronaGallery: typeof coronaGallery } }
window.coronaGallery = coronaGallery;
