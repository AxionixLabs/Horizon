import { createDistantSky } from "../../frontend/features/task-header/galaxy/render/distant-sky.js";
import { createDeepSpace } from "../../frontend/features/task-header/galaxy/render/deep-space.js";
import { createVacuumTransition, type VacuumStyle } from "../../frontend/features/task-header/galaxy/effects/vacuum-transition.js";

const root = document.querySelector<HTMLElement>("#scene")!;
const backdrop = createDeepSpace(root), renderer = createDistantSky(root);
const seeds = new Map<VacuumStyle, number>();
for (let seed = 1; seeds.size < 3; seed++) {
  const style = createVacuumTransition(seed).style;
  if (!seeds.has(style)) seeds.set(style, seed);
}
function draw(style: VacuumStyle, progress: number, economy = false, busy = false, variant = 0) {
  let seed = seeds.get(style)! + variant * 100;
  while (createVacuumTransition(seed).style !== style) seed++;
  renderer.render({ kind: "vacuum", seed, transition: createVacuumTransition(seed), startTime: 0, duration: 35, age: progress * 35 }, economy, busy);
}
function sample(style: VacuumStyle, progress: number, economy = false, busy = false, variant = 0) {
  draw(style, progress, economy, busy, variant);
  const canvas = root.querySelector<HTMLCanvasElement>(".galaxy-distant-events")!;
  const pixels = canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height).data;
  let hash = 0, nonzero = 0, energy = 0, maxAlpha = 0, bright = 0;
  for (let i = 0; i < pixels.length; i += 4) {
    hash = Math.imul(hash ^ pixels[i]!, 31) ^ pixels[i + 1]! ^ pixels[i + 2]! ^ pixels[i + 3]!;
    const alpha = pixels[i + 3]!;
    if (alpha) nonzero++;
    maxAlpha = Math.max(maxAlpha, alpha);
    const light = (pixels[i]! + pixels[i + 1]! + pixels[i + 2]!) * alpha / 255;
    energy += light;
    if (light > 250) bright++;
  }
  return { hash, nonzero, energy, maxAlpha, brightFraction: bright / (pixels.length / 4) };
}
function resize(width: number, height: number) {
  root.style.width = `${width}px`; root.style.height = `${height}px`;
  renderer.resize(width, height);
}
function benchmark() {
  const times = [];
  for (let i = 0; i < 200; i++) {
    const start = performance.now(); draw("fold", .35 + i / 2000);
    if (i > 30) times.push(performance.now() - start);
  }
  times.sort((a, b) => a - b);
  return { median: times[Math.floor(times.length / 2)], p95: times[Math.floor(times.length * .95)] };
}
resize(1080, 600);
window.vacuumGallery = { draw, sample, resize, benchmark, clear: () => renderer.render(undefined, false, false), dispose: () => { renderer.dispose(); backdrop.dispose(); } };
declare global { interface Window { vacuumGallery: { draw: typeof draw; sample: typeof sample; resize: typeof resize; benchmark: typeof benchmark; clear: () => boolean; dispose: () => void } } }
