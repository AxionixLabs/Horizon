import { createBlackHoleRenderer } from "../../frontend/features/task-header/galaxy/render/black-hole.js";
import { DEBRIS_SIZE } from "../../frontend/features/task-header/galaxy/render/tidal-debris.js";
import { createDisruption, type DisruptionStyle, type JetStyle } from "../../frontend/features/task-header/galaxy/effects/tidal-disruption.js";
import { accretionPose } from "../../frontend/features/task-header/galaxy/render/accretion-disk.js";
import { accretionWeather } from "../../frontend/features/task-header/galaxy/effects/accretion-weather.js";

const renderer = createBlackHoleRenderer();
const { width, height, x: centerX, y: centerY } = DEBRIS_SIZE;
const probe = document.createElement("canvas"); probe.width = width; probe.height = height;
const c = probe.getContext("2d", { willReadFrequently: true })!;
function draw(age: number, reduced = false, economy = false, style: DisruptionStyle = "jet", jet: JetStyle = "knotted", size = 1.1, time = age, ambient = false) {
  const event = createDisruption(713, style, jet, size); event.age = age * event.duration / 28;
  renderer.render(time, reduced, ambient ? undefined : event, economy);
  c.clearRect(0, 0, width, height);
  c.drawImage(renderer.debrisCanvas, 0, 0, width, height);
  c.drawImage(renderer.canvas, DEBRIS_SIZE.x - 80, DEBRIS_SIZE.y - 51, 160, 112);
}
function sample(age: number, reduced = false, economy = false, style: DisruptionStyle = "jet", jet: JetStyle = "knotted", size = 1.1, time = age) {
  draw(age, reduced, economy, style, jet, size, time);
  const pixels = c.getImageData(0, 0, width, height).data;
  let hash = 0, outside = 0, border = 0, energy = 0;
  const angle = accretionPose(reduced ? 0 : time).angle, jetSides = [0, 0];
  for (let i = 0; i < pixels.length; i += 4) {
    hash = Math.imul(hash ^ pixels[i]!, 31) ^ pixels[i + 1]! ^ pixels[i + 2]! ^ pixels[i + 3]!;
    const x = i / 4 % width, y = Math.floor(i / 4 / width);
    const dx = x - centerX, dy = y - centerY;
    const polarX = dx * Math.cos(angle) + dy * Math.sin(angle), polarY = -dx * Math.sin(angle) + dy * Math.cos(angle);
    // Probe cool light beyond both disk poles, excluding the warm debris and core.
    if (Math.abs(polarX) < 65 && Math.abs(polarY) > 75 && pixels[i + 2]! > pixels[i]! && pixels[i + 3]! > 8) jetSides[polarY > 0 ? 0 : 1]!++;
    if (Math.hypot(x - centerX, y - centerY) > 70) {
      if (pixels[i + 3]! > 20) outside++;
      energy += (pixels[i]! + pixels[i + 1]! + pixels[i + 2]!) * pixels[i + 3]! / 255;
    }
    if ((x < 2 || x > width - 3 || y < 2 || y > height - 3) && pixels[i + 3]! > 5) border++;
  }
  return { hash, outside, energy, border, jetSides, core: [...c.getImageData(centerX, centerY - 8, 1, 1).data] };
}
const weatherPeaks = (["eclipse", "shear", "flare"] as const).map(mode => {
  for (let time = 0; time < 600; time += .5) if (accretionWeather(time, 713)[mode] > .99) return { mode, time };
  throw new Error(`Missing black-hole weather: ${mode}`);
});
function weatherFrames() {
  return weatherPeaks.map(({ mode, time }) => {
    renderer.render(time, false);
    const context = renderer.canvas.getContext("2d")!;
    const first = renderer.canvas.toDataURL();
    renderer.render(time, false);
    return { mode, time, held: first === renderer.canvas.toDataURL(), core: [...context.getImageData(160, 86, 1, 1).data] };
  });
}
function gallery(mode: "events" | "jets" | "motion" | "weather") {
  const styles = ["stream", "fan", "jet"] as const, labels = ["长丝撕裂", "扇状回落", "吸积喷流"];
  const jets = ["pencil", "knotted", "precessing"] as const, jetLabels = ["细束", "结节脉冲", "弯曲射流"];
  for (let i = 0; i < 9; i++) {
    const row = Math.floor(i / 3), column = i % 3;
    let title = "";
    if (mode === "events") {
      const age = [4, 10, 18][column]!;
      draw(age, false, false, styles[row]!, "knotted", 1.25);
      title = `${labels[row]} · ${["接近", "撕裂", "射线暴"][column]}`;
    } else if (mode === "jets") {
      const size = [.7, 1.1, 1.5][column]!;
      draw(18, false, false, "jet", jets[row]!, size, 18);
      title = `${jetLabels[row]} · ${["小恒星", "中恒星", "大恒星"][column]}`;
    } else if (mode === "weather") {
      const time = weatherPeaks[row]!.time + (column - 1) * 5;
      draw(0, false, false, "jet", "pencil", 1, time, true);
      title = `${["暗潮吞噬", "引力撕扯", "余烬喷发"][row]} · ${time.toFixed(1)}s`;
    } else {
      const time = [0, .6, 1.2, 15, 30, 45, 60, 75, 90][i]!;
      draw(0, false, false, "jet", "pencil", 1, time, true);
      title = `${time}s · 吸积盘方位`;
    }
    document.querySelector(`#label-${i}`)!.textContent = title;
    const target = document.querySelector<HTMLCanvasElement>(`#phase-${i}`)!;
    target.getContext("2d")!.clearRect(0, 0, width, height);
    if (mode === "weather") target.getContext("2d")!.drawImage(probe, centerX - 86, centerY - 65, 172, 130, 0, 110, 500, 378);
    else target.getContext("2d")!.drawImage(probe, 0, 0);
  }
}
function diskMotion() {
  const frames = [0, .6, 1.2].map(time => {
    renderer.render(time, false);
    return renderer.canvas.getContext("2d")!.getImageData(0, 0, renderer.canvas.width, renderer.canvas.height).data;
  });
  return frames.slice(1).map(pixels => {
    let active = 0, changed = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      if (Math.max(pixels[i + 3]!, frames[0]![i + 3]!) <= 20) continue;
      active++;
      if ([0, 1, 2, 3].reduce((sum, channel) => sum + Math.abs(pixels[i + channel]! - frames[0]![i + channel]!), 0) > 35) changed++;
    }
    return changed / active;
  });
}
function benchmark(economy: boolean, style: DisruptionStyle, jet: JetStyle) {
  const times: number[] = [];
  const event = createDisruption(713, style, jet, 1.5);
  for (let i = 0; i < 300; i++) {
    const start = performance.now();
    event.age = (14 + i / 60) * event.duration / 28;
    renderer.render(14 + i / 60, false, event, economy);
    if (i > 30) times.push(performance.now() - start);
  }
  times.sort((a, b) => a - b);
  return { median: times[Math.floor(times.length / 2)], p95: times[Math.floor(times.length * .95)] };
}
export const blackHoleGallery = { sample, gallery, benchmark, diskMotion, weatherFrames, dispose: renderer.dispose };
declare global { interface Window { blackHoleGallery: typeof blackHoleGallery } }
window.blackHoleGallery = blackHoleGallery;
