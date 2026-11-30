import { makeLayer } from "./canvas.js";

function random(seed: number) {
  let value = seed;
  return () => { value = Math.imul(1664525, value) + 1013904223 | 0; return (value >>> 0) / 4294967296; };
}

/** Two bounded rasters; camera updates only composite transforms, never repaint them. */
export function createDeepSpace(root: HTMLElement) {
  const container = document.createElement("div"); container.className = "galaxy-depth"; container.setAttribute("aria-hidden", "true");
  const far = makeLayer(1280, 560, 1), dust = makeLayer(768, 336, 1), rng = random(80753);
  far.image.className = "galaxy-depth-stars"; dust.image.className = "galaxy-depth-dust";
  for (let i = 0; i < 360; i++) {
    const x = rng() * 1280, y = rng() * 560, radius = i < 18 ? .7 + rng() * .45 : .25 + rng() * .35;
    far.context.fillStyle = `rgba(${i % 4 ? "182,207,219" : "221,205,179"},${.16 + rng() * .43})`;
    far.context.beginPath(); far.context.arc(x, y, radius, 0, Math.PI * 2); far.context.fill();
    if (i < 12) {
      const halo = far.context.createRadialGradient(x, y, 0, x, y, 4);
      halo.addColorStop(0, "#bfd8e535"); halo.addColorStop(1, "#bfd8e500");
      far.context.fillStyle = halo; far.context.fillRect(x - 4, y - 4, 8, 8);
    }
  }
  // A fixed grain field makes the dust irregular without animated noise or star flicker.
  const grid = Float32Array.from({ length: 65 * 33 }, () => rng());
  const noise = (x: number, y: number) => {
    const ix = Math.floor(x), iy = Math.floor(y), tx = x - ix, ty = y - iy;
    const fx = tx * tx * (3 - 2 * tx), fy = ty * ty * (3 - 2 * ty);
    const a = grid[iy * 65 + ix]!, b = grid[iy * 65 + ix + 1]!, c = grid[(iy + 1) * 65 + ix]!, d = grid[(iy + 1) * 65 + ix + 1]!;
    return (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy;
  };
  const data = dust.context.createImageData(768, 336);
  for (let x = 0; x < 768; x++) {
    const u = x / 768, center = .86 - .68 * u + Math.sin(u * 8) * .035;
    for (let y = 0; y < 336; y++) {
      const v = y / 336, grain = noise(u * 63, v * 31), broad = noise(u * 15, v * 7);
      const offset = v - center + (broad - .5) * .11;
      const cloud = Math.exp(-offset * offset / .012) * (.2 + grain * .8);
      const nx = (u - .76 + (broad - .5) * .12) / .29, ny = (v - .29 + (grain - .5) * .11) / .34;
      const nebula = Math.exp(-(nx * nx + ny * ny) * 2.4) * Math.max(0, broad * .8 + grain * .6 - .3);
      const filament = Math.exp(-Math.pow((v - .64 + .2 * Math.sin(u * 5) + (broad - .5) * .16) / .1, 2)) * Math.max(0, grain - .3);
      const lane = Math.exp(-Math.pow((offset + .018 + Math.sin(u * 17) * .012) / .034, 2)) * (.3 + broad * .7);
      const edge = Math.min(1, Math.min(u, 1 - u, v, 1 - v) * 10), index = (y * 768 + x) * 4;
      // Signed opacity crosses zero smoothly, avoiding a hard boundary between emission and dust.
      const radiance = cloud * .08 + nebula * .25 + filament * .09 - lane * .22, dark = radiance < 0;
      const cool = nebula / (nebula + filament + .001);
      data.data[index] = dark ? 3 : 174 - cool * 83;
      data.data[index + 1] = dark ? 9 : 143 + cool * 10;
      data.data[index + 2] = dark ? 15 : 112 + cool * 66;
      data.data[index + 3] = Math.round(Math.abs(radiance) * edge * 255);
    }
  }
  dust.context.putImageData(data, 0, 0);
  container.append(far.image, dust.image); root.prepend(container);
  let lastX = NaN, lastY = NaN;
  return {
    update(x: number, y: number) {
      if (Math.abs(lastX - x) < .01 && Math.abs(lastY - y) < .01) return;
      lastX = x; lastY = y;
      far.image.style.transform = `translate3d(${(x * .12).toFixed(2)}px,${(y * .12).toFixed(2)}px,0)`;
      dust.image.style.transform = `translate3d(${(x * .5).toFixed(2)}px,${(y * .5).toFixed(2)}px,0)`;
    },
    dispose() { container.remove(); for (const image of [far.image, dust.image]) { image.width = 1; image.height = 1; } },
  };
}
