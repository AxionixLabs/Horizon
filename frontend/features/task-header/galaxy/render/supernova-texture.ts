import type { SupernovaDesign } from "../effects/supernova.js";
import { supernovaShell } from "../effects/supernova.js";
import { makeLayer } from "./canvas.js";

export const SUPERNOVA_PALETTES = [
  { warm: [241, 128, 82], cool: [72, 191, 218], light: "#fff0ca" },
  { warm: [244, 180, 99], cool: [104, 139, 233], light: "#fff3d6" },
  { warm: [226, 116, 167], cool: [89, 202, 173], light: "#fff0e7" },
  { warm: [180, 135, 230], cool: [231, 164, 88], light: "#f5eaff" },
] as const;
const SIZE = 320;

/** Bounded work during the quiet precursor; no large synchronous raster at the flash. */
export function createSupernovaTexture(seed: number, design: SupernovaDesign) {
  const gas = makeLayer(SIZE, SIZE, 1), veil = makeLayer(SIZE, SIZE, 1), dust = makeLayer(SIZE, SIZE, 1);
  const layers = [gas, veil, dust], buffers = layers.map(layer => layer.context.createImageData(SIZE, SIZE));
  const palette = SUPERNOVA_PALETTES[design.palette]!;
  const hash = (x: number, y: number) => {
    let n = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ seed;
    n = Math.imul(n ^ n >>> 13, 1274126177); return ((n ^ n >>> 16) >>> 0) / 4294967295;
  };
  const noise = (x: number, y: number) => {
    const ix = Math.floor(x), iy = Math.floor(y), tx = x - ix, ty = y - iy;
    const sx = tx * tx * (3 - 2 * tx), sy = ty * ty * (3 - 2 * ty);
    return (hash(ix, iy) * (1 - sx) + hash(ix + 1, iy) * sx) * (1 - sy)
      + (hash(ix, iy + 1) * (1 - sx) + hash(ix + 1, iy + 1) * sx) * sy;
  };
  let row = 0;
  return {
    gas: gas.image, veil: veil.image, dust: dust.image,
    get ready() { return row === SIZE; },
    prepare() {
      if (row === SIZE) return;
      const end = Math.min(SIZE, row + 4);
      for (let y = row; y < end; y++) for (let x = 0; x < SIZE; x++) {
        const u = (x / SIZE - .5) * 2, v = (y / SIZE - .5) * 2;
        const angle = Math.atan2(v, u), r = Math.hypot(u, v), shell = supernovaShell(angle, design);
        const broad = noise(u * 4 + 10, v * 4 + 20);
        const wx = u + (broad - .5) * .14, wy = v + Math.sin(u * 7 + design.phase) * .035;
        const middle = noise(wx * 11 + 30, wy * 11 + 35), fine = noise(wx * 31 + 40, wy * 31 + 50), detail = noise(wx * 79 + 60, wy * 79 + 70);
        const warp = (broad - .5) * .15 + (fine - .5) * .025;
        const rim = Math.exp(-(((r - shell + warp) / (.035 + middle * .065)) ** 2));
        const inner = Math.exp(-(((r - shell * .70 + warp * 1.6) / .19) ** 2));
        const volume = Math.exp(-((r / (shell * .9)) ** 4));
        const web = Math.max(0, 1 - Math.abs(fine - .48) * 6) ** 2 * (.45 + detail * .55);
        const lace = Math.max(0, middle * 1.2 + fine * .4 - .4) ** 2;
        const filament = design.style === "filament", bipolar = design.style === "bipolar";
        const shellWeight = filament ? .45 : bipolar ? .8 : 1.25;
        const clumps = Math.max(.03, middle * 1.5 - .35) * (.28 + fine * .48 + detail * .5);
        const strands = web * (inner * .42 + volume * (filament ? .8 : .22)) * (.3 + middle);
        const cloud = Math.min(1, rim * clumps * shellWeight + strands + lace * volume * (filament ? .5 : .24));
        const haze = volume * Math.max(0, broad * .4 + middle * .5 + fine * .1 - .27);
        const edge = Math.max(0, Math.min(1, (1 - r) * 12));
        const cool = Math.min(1, Math.max(0, (shell - r) * 5 + .15 + (middle - .5) * .9));
        const index = (y * SIZE + x) * 4;
        for (let channel = 0; channel < 3; channel++) {
          buffers[0]!.data[index + channel] = palette.warm[channel]! * (1 - cool) + palette.cool[channel]! * cool;
          buffers[1]!.data[index + channel] = palette.cool[channel]! * .8 + 45;
          buffers[2]!.data[index + channel] = [3, 7, 13][channel]!;
        }
        buffers[0]!.data[index + 3] = Math.round(cloud * edge * 205);
        buffers[1]!.data[index + 3] = Math.round((haze * 1.1 + inner * web * .14) * edge * 180);
        buffers[2]!.data[index + 3] = Math.round(volume * Math.max(0, .64 - broad) * Math.max(0, .74 - middle) * edge * 420);
      }
      row = end;
      if (row === SIZE) {
        for (let i = 0; i < layers.length; i++) layers[i]!.context.putImageData(buffers[i]!, 0, 0);
        buffers.length = 0;
      }
    },
    dispose() { for (const layer of layers) layer.image.width = layer.image.height = 1; buffers.length = 0; },
  };
}
