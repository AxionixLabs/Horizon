import type { SystemTheme } from "../model/system-themes.js";
import { makeLayer } from "./canvas.js";
import type { CoronaProfile } from "../effects/corona-profile.js";

export const SURFACE_SIZE = 64, SURFACE_FRAMES = 64;
const hash = (x: number, y: number) => {
  let h = Math.imul(x & 31, 374761393) ^ Math.imul(y, 668265263);
  h = Math.imul(h ^ h >>> 13, 1274126177);
  return ((h ^ h >>> 16) >>> 0) / 4294967295;
};
function grain(u: number, v: number) {
  const x = Math.floor(u), y = Math.floor(v), a = u - x, b = v - y;
  const sx = a * a * (3 - 2 * a), sy = b * b * (3 - 2 * b);
  return (hash(x, y) * (1 - sx) + hash(x + 1, y) * sx) * (1 - sy) + (hash(x, y + 1) * (1 - sx) + hash(x + 1, y + 1) * sx) * sy;
}

/** A periodic spherical texture atlas. Two cached samples blend without regenerating pixels. */
export function createStellarSurface(theme: SystemTheme, corona?: CoronaProfile) {
  const { image, context } = makeLayer(SURFACE_SIZE * SURFACE_FRAMES, SURFACE_SIZE, 1);
  const pixels = context.createImageData(image.width, image.height);
  const spots=(corona?.paths.slice(0,3)??[]).map(path=>{
    const angle=Math.atan2(path.points[1]!,path.points[0]!)+(corona?.rotation??0);
    return {x:Math.cos(angle)*.72,y:Math.sin(angle)*.72,energy:Float32Array.from({length:SURFACE_FRAMES},(_,frame)=>.6+.4*Math.sin(frame/SURFACE_FRAMES*Math.PI*2+angle))};
  });
  for (let y = 0; y < SURFACE_SIZE; y++) for (let x = 0; x < SURFACE_SIZE; x++) {
    const nx = (x + .5 - 32) / 32, ny = (y + .5 - 32) / 32, d = nx * nx + ny * ny;
    if (d >= 1) continue;
    const longitude = Math.atan2(nx, Math.sqrt(1 - d)) / (Math.PI * 2) * 32, latitude = Math.asin(ny) * 14;
    const edge = Math.min(1, (1 - Math.sqrt(d)) * 24);
    const weights=spots.map(spot=>Math.exp(-((nx-spot.x)**2+(ny-spot.y)**2)/.024));
    for (let frame = 0; frame < SURFACE_FRAMES; frame++) {
      const u = longitude + frame / SURFACE_FRAMES * 32;
      const frequency = theme.family === "ember" ? .72 : theme.family === "ice" ? 1.8 : 1.2;
      const value = grain(u, latitude) * .45 + grain(u * 2, latitude * frequency * 2) * .55;
      const index = (y * image.width + frame * SURFACE_SIZE + x) * 4, bright = value > .54;
      let activity = 0;
      for(let i=0;i<spots.length;i++)activity+=weights[i]!*spots[i]!.energy[frame]!;
      const limb=.66+.34*Math.sqrt(1-d),tone = bright ? theme.surfaceLight : theme.surfaceDark;
      pixels.data[index] = tone[0]; pixels.data[index + 1] = tone[1]; pixels.data[index + 2] = tone[2];
      pixels.data[index + 3] = Math.min(220,Math.round((Math.abs(value - .54) * (bright ? 140 : theme.family === "ember" ? 230 : 180)*limb+activity*70) * edge));
    }
  }
  context.putImageData(pixels, 0, 0);
  return image;
}

export function surfaceSample(time: number, economy: boolean) {
  const step = economy ? 2 : 1;
  const position = ((time * 4 % SURFACE_FRAMES) + SURFACE_FRAMES) % SURFACE_FRAMES;
  const frame = Math.floor(position / step) * step;
  return { frame, next: (frame + step) % SURFACE_FRAMES, blend: (position - frame) / step };
}
