import { createDistantSky } from "../../frontend/features/task-header/galaxy/render/distant-sky.js";
import { createDeepSpace } from "../../frontend/features/task-header/galaxy/render/deep-space.js";
import { createSupernova, type SupernovaStyle, type SupernovaVisit } from "../../frontend/features/task-header/galaxy/effects/supernova.js";

const root = document.querySelector<HTMLElement>("#scene")!;
const backdrop = createDeepSpace(root), renderer = createDistantSky(root);
const seeds = new Map<SupernovaStyle, number>();
for (let seed = 1; seeds.size < 4; seed++) { const style = createSupernova(seed).style; if (!seeds.has(style)) seeds.set(style, seed); }
function event(style: SupernovaStyle, age: number, variant = 0): SupernovaVisit {
  let seed = seeds.get(style)! + variant * 100;
  while (createSupernova(seed).style !== style) seed++;
  return { kind: "supernova", seed, design: { ...createSupernova(seed), x: .5, y: .48, scale: 1 }, startTime: 0, duration: 50, age };
}
function draw(style: SupernovaStyle, age: number, economy = false, retired = false, busy = false, variant = 0) {
  const visit = event(style, age, variant);
  renderer.render(retired ? undefined : visit, economy, busy, retired ? [visit] : []);
}
function seek(style: SupernovaStyle, age: number, economy = false, variant = 0) {
  renderer.render(undefined, economy, false);
  for (let i = 0; i <= 90; i++) draw(style, age * i / 90, economy, false, false, variant);
}
function pixels() {
  const canvas = root.querySelector<HTMLCanvasElement>(".galaxy-distant-events")!;
  const data = canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height).data;
  let hash = 0, nonzero = 0, energy = 0, bright = 0, outerEnergy = 0;
  for (let i = 0; i < data.length; i += 4) {
    hash = Math.imul(hash ^ data[i]!, 31) ^ data[i + 1]! ^ data[i + 2]! ^ data[i + 3]!;
    if (data[i + 3]) nonzero++;
    const light = (data[i]! + data[i + 1]! + data[i + 2]!) * data[i + 3]! / 255;
    energy += light; if (light > 250) bright++;
    const x = i / 4 % canvas.width - canvas.width * .5, y = Math.floor(i / 4 / canvas.width) - canvas.height * .48;
    const distanceSquared = x * x + y * y;
    if (distanceSquared >= 225 && distanceSquared < 5625) outerEnergy += light;
  }
  return { hash, nonzero, energy, outerEnergy, brightFraction: bright / (data.length / 4) };
}
function resize(width: number, height: number) { root.style.width = `${width}px`; root.style.height = `${height}px`; renderer.resize(width, height); }
function benchmark() {
  seek("filament", 20); const draws: number[] = [];
  for (let i = 0; i < 240; i++) {
    const start = performance.now(); draw("filament", 20 + i / 60);
    if (i > 30) draws.push(performance.now() - start);
  }
  draws.sort((a, b) => a - b);
  return { median: draws[Math.floor(draws.length / 2)], p95: draws[Math.floor(draws.length * .95)] };
}
function remnantMotion(style: SupernovaStyle) {
  seek(style, 70);
  const canvas = root.querySelector<HTMLCanvasElement>(".galaxy-distant-events")!;
  const context = canvas.getContext("2d")!;
  const capture = () => context.getImageData(0, 0, canvas.width, canvas.height).data;
  const first = capture();
  const difference = (pixels: Uint8ClampedArray) => {
    let total = 0, delta = 0;
    for (let i = 0; i < first.length; i += 4) {
      const before = (first[i]! + first[i + 1]! + first[i + 2]!) * first[i + 3]! / 255;
      const after = (pixels[i]! + pixels[i + 1]! + pixels[i + 2]!) * pixels[i + 3]! / 255;
      total += Math.max(before, after); delta += Math.abs(after - before);
    }
    return delta / total;
  };
  draw(style, 70); const held = difference(capture());
  draw(style, 70 + 1 / 60); const nextFrame = difference(capture());
  draw(style, 85); const evolved = difference(capture());
  return { held, nextFrame, evolved };
}
function crowded(age: number, economy = false) {
  renderer.render(event("shell", age), economy, false, [event("filament", age + 60), event("ring", age + 80)]);
}
async function animate() {
  renderer.render(undefined, false, false);
  const costs: number[] = [], gaps: number[] = [];
  let previous = 0;
  const baseline: number[] = [];
  for (let i = 0; i < 60; i++) {
    const stamp = await new Promise<number>(resolve => requestAnimationFrame(resolve));
    if (previous) baseline.push(stamp - previous); previous = stamp;
  }
  previous = 0;
  for (let i = 0; i < 150; i++) {
    const stamp = await new Promise<number>(resolve => requestAnimationFrame(resolve));
    if (previous) gaps.push(stamp - previous); previous = stamp;
    const start = performance.now(); crowded(9 + i / 60); costs.push(performance.now() - start);
  }
  costs.sort((a, b) => a - b); gaps.sort((a, b) => a - b); baseline.sort((a, b) => a - b);
  return { drawP95: costs[Math.floor(costs.length * .95)], baselineFrameP95: baseline[Math.floor(baseline.length * .95)], frameP95: gaps[Math.floor(gaps.length * .95)], longestFrame: gaps.at(-1) };
}
resize(1080, 600);
window.supernovaGallery = { draw, seek, pixels, resize, benchmark, remnantMotion, crowded, animate,
  clear: () => renderer.render(undefined, false, false), dispose: () => { renderer.dispose(); backdrop.dispose(); } };
declare global { interface Window { supernovaGallery: { draw: typeof draw; seek: typeof seek; pixels: typeof pixels; resize: typeof resize; benchmark: typeof benchmark; remnantMotion: typeof remnantMotion; crowded: typeof crowded; animate: typeof animate; clear: () => boolean; dispose: () => void } } }
