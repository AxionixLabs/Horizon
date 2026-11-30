import { smoothstep } from "../math/celestial-light.js";
import { makeLayer } from "./canvas.js";

export const PHASE_SIZE = 64;
export const PHASE_COUNT = 65;

/** One shared 1 MiB alpha atlas per engine, generated once, never in the draw loop. */
export function createPhaseAtlas() {
  const { image, context } = makeLayer(PHASE_SIZE * PHASE_COUNT, PHASE_SIZE, 1);
  const pixels = context.createImageData(image.width, image.height);
  for (let phase = 0; phase < PHASE_COUNT; phase++) {
    const lz = phase / (PHASE_COUNT - 1) * 2 - 1, lx = Math.sqrt(Math.max(0, 1 - lz * lz));
    for (let y = 0; y < PHASE_SIZE; y++) for (let x = 0; x < PHASE_SIZE; x++) {
      const nx = (x + .5 - PHASE_SIZE / 2) / (PHASE_SIZE / 2), ny = (y + .5 - PHASE_SIZE / 2) / (PHASE_SIZE / 2);
      const squared = nx * nx + ny * ny;
      if (squared >= 1) continue;
      const incidence = nx * lx + Math.sqrt(1 - squared) * lz;
      const direct = smoothstep(-.045,.085,incidence)*(.12+.88*Math.sqrt(Math.max(0,incidence)));
      const edge = Math.min(1, (1 - Math.sqrt(squared)) * PHASE_SIZE / 2);
      const index = (y * image.width + phase * PHASE_SIZE + x) * 4;
      pixels.data[index] = 5; pixels.data[index + 1] = 10; pixels.data[index + 2] = 17;
      pixels.data[index + 3] = Math.round((.83 - .83 * direct) * 255 * edge);
    }
  }
  context.putImageData(pixels, 0, 0);
  return image;
}

export function phaseIndex(lightZ: number) {
  return Math.round((Math.max(-1, Math.min(1, lightZ)) + 1) / 2 * (PHASE_COUNT - 1));
}
