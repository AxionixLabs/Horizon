import { createBlackHoleRenderer } from "../../frontend/features/task-header/galaxy/render/black-hole.js";
import { DEBRIS_SIZE } from "../../frontend/features/task-header/galaxy/render/tidal-debris.js";

const renderer = createBlackHoleRenderer();
const probe = document.createElement("canvas"); probe.width = 500; probe.height = 400;
const c = probe.getContext("2d", { willReadFrequently: true })!;
function draw(age: number, reduced = false, economy = false) {
  renderer.render(age, reduced, { seed: 713, duration: 28, age }, economy);
  c.clearRect(0, 0, 500, 400);
  c.drawImage(renderer.debrisCanvas, 0, 0, 500, 400);
  c.drawImage(renderer.canvas, DEBRIS_SIZE.x - 80, DEBRIS_SIZE.y - 51, 160, 112);
}
function sample(age: number, reduced = false, economy = false) {
  draw(age, reduced, economy);
  const pixels = c.getImageData(0, 0, 500, 400).data;
  let hash = 0, outside = 0;
  for (let i = 0; i < pixels.length; i += 4) {
    hash = Math.imul(hash ^ pixels[i]!, 31) ^ pixels[i + 1]! ^ pixels[i + 2]! ^ pixels[i + 3]!;
    const x = i / 4 % 500, y = Math.floor(i / 4 / 500);
    if (pixels[i + 3]! > 20 && Math.hypot(x - 250, y - 200) > 70) outside++;
  }
  return { hash, outside, core: [...c.getImageData(250, 192, 1, 1).data] };
}
function gallery() {
  for (const age of [0, 4, 8, 12, 17, 24]) {
    draw(age);
    const target = document.querySelector<HTMLCanvasElement>(`#phase-${age}`)!;
    target.getContext("2d")!.drawImage(probe, 0, 0);
  }
}
function benchmark(economy: boolean) {
  const times: number[] = [];
  for (let i = 0; i < 300; i++) {
    const start = performance.now();
    renderer.render(14 + i / 60, false, { seed: 713, age: 14 + i / 60, duration: 28 }, economy);
    if (i > 30) times.push(performance.now() - start);
  }
  times.sort((a, b) => a - b);
  return { median: times[Math.floor(times.length / 2)], p95: times[Math.floor(times.length * .95)] };
}
export const blackHoleGallery = { sample, gallery, benchmark, dispose: renderer.dispose };
declare global { interface Window { blackHoleGallery: typeof blackHoleGallery } }
window.blackHoleGallery = blackHoleGallery;
