import { makeLayer } from "./canvas.js";
import type { AccretionWeather } from "../effects/accretion-weather.js";

const BANDS = [
  { from: .22, to: .47, radius: 23, phase: .3 },
  { from: .42, to: .72, radius: 37, phase: 2.1 },
  { from: .67, to: .98, radius: 54, phase: 4.2 },
] as const;

export interface AccretionPose { angle: number; inclination: number }

/** Slow precession and a changing apparent inclination, shared with both polar jets. */
export function accretionPose(time: number): AccretionPose {
  return { angle: .5 * Math.sin(time * .095 - .7) + .16 * Math.sin(time * .043 + 1.3),
    inclination: .28 + .09 * Math.sin(time * .073 + .6) + .035 * Math.sin(time * .14) };
}

/** Differential rotation in the disk plane; projection and the shadow remain stationary. */
export function accretionAngle(time: number, radius: number) {
  return time * .95 * (23 / radius) ** 1.5;
}

/** Three feathered annuli, cached once. No pixel generation, random sampling or blur per frame. */
export function createAccretionDisk() {
  const layers = BANDS.map(() => makeLayer(256, 256, 1));
  const images = layers.map(layer => layer.context.createImageData(256, 256));
  for (let y = 0; y < 256; y++) for (let x = 0; x < 256; x++) {
    const dx = (x - 127.5) / 128, dy = (y - 127.5) / 128, r = Math.hypot(dx, dy), a = Math.atan2(dy, dx);
    if (r < .22 || r > .98) continue;
    const heat = Math.exp(-(r - .25) * 2.4), i = (y * 256 + x) * 4;
    const fibers = .52 + .28 * Math.sin(r * 93 + a * 3 + Math.sin(a * 2 + r * 12) * 2.1)
      + .2 * Math.sin(r * 149 - a * 7);
    // Uneven arcs make advection readable at the real 160px size, without blinking the whole disk.
    const knot = Math.exp((Math.cos(a + r * 9) - 1) * 5.5);
    const counter = Math.exp((Math.cos(a - r * 6 + 2) - 1) * 9);
    for (const [index, band] of BANDS.entries()) {
      if (r <= band.from || r >= band.to) continue;
      const edge = Math.min(1, (r - band.from) / .035) * Math.min(1, (band.to - r) / .045);
      const pixels = images[index]!.data;
      pixels[i] = 205 + heat * 50; pixels[i + 1] = 80 + heat * 165; pixels[i + 2] = 40 + heat * 185;
      pixels[i + 3] = 255 * Math.min(1, edge * (.18 + heat * .76) * (fibers * .48 + knot * 1.5 + counter * .7));
    }
  }
  layers.forEach((layer, i) => layer.context.putImageData(images[i]!, 0, 0));
  return {
    draw(c: CanvasRenderingContext2D, time: number, inclination: number, weather: AccretionWeather) {
      c.save(); c.scale(1, inclination);
      for (const [index, band] of BANDS.entries()) {
        c.save(); c.rotate(band.phase + accretionAngle(time, band.radius) + weather.twist * (1 - index * .22));
        c.globalAlpha *= Math.min(1, .96 - weather.eclipse * (.42 + index * .15) + weather.flare * .22);
        c.scale(1 + weather.shear * .035 * Math.sin(index + time * .2), 1 - weather.shear * .045);
        c.drawImage(layers[index]!.image, -65, -65, 130, 130); c.restore();
      }
      c.restore();
    },
    dispose() { for (const layer of layers) layer.image.width = layer.image.height = 1; },
  };
}
