import { makeLayer } from "./canvas.js";
import { createTidalDebris } from "./tidal-debris.js";
import { disruptionPhase, type TidalDisruption } from "../effects/tidal-disruption.js";

const TAU = Math.PI * 2;
const WIDTH = 160, HEIGHT = 112;

/** The distant object never follows camera or project sorting, keeping its hit area still. */
export function blackHolePlacement(width: number, height: number) {
  const compact = width < 650, scale = compact ? .74 : 1;
  return { x: Math.max(8, Math.min(width - WIDTH * scale - 8, width * (compact ? .18 : .88) - WIDTH * scale / 2)),
    y: Math.max(8, Math.min(height - HEIGHT * scale - 8, height * (compact ? .13 : .20) - HEIGHT * scale / 2)), scale };
}

/** A warm filament texture is built once. Motion only composites the bounded rasters. */
function accretionTexture() {
  const layer = makeLayer(256, 256, 1), pixels = layer.context.createImageData(256, 256);
  for (let y = 0; y < 256; y++) for (let x = 0; x < 256; x++) {
    const dx = (x - 127.5) / 128, dy = (y - 127.5) / 128, r = Math.hypot(dx, dy), a = Math.atan2(dy, dx);
    if (r < .22 || r > .98) continue;
    const edge = Math.min(1, (r - .22) * 30) * Math.max(0, Math.min(1, (.98 - r) * 6));
    const bands = .55 + .23 * Math.sin(r * 72 + a * 3 + Math.sin(a * 2 + r * 12) * 2.1)
      + .14 * Math.sin(r * 130 - a * 7) + .08 * Math.sin(a * 18 + r * 32);
    const filaments = .68 + .32 * Math.sin(a * 7 + r * 30) ** 2;
    const heat = Math.exp(-(r - .25) * 2.4), i = (y * 256 + x) * 4;
    pixels.data[i] = 230 + heat * 25;
    pixels.data[i + 1] = 155 + heat * 90;
    pixels.data[i + 2] = 100 + heat * 125;
    pixels.data[i + 3] = 255 * Math.min(1, edge * (.2 + heat * .8) * bands * filaments * 1.6);
  }
  layer.context.putImageData(pixels, 0, 0);
  return layer;
}

export function createBlackHoleRenderer() {
  const layer = makeLayer(WIDTH, HEIGHT, 2), disk = accretionTexture(), lens = makeLayer(WIDTH, HEIGHT, 2);
  layer.image.className = "galaxy-black-hole-core";
  const debris = createTidalDebris();
  const c = lens.context;
  c.translate(80, 51); c.rotate(-.16);
  const halo = c.createRadialGradient(0, 0, 12, 0, 0, 41);
  halo.addColorStop(0, "#ffe5c500"); halo.addColorStop(.18, "#e6b57c12"); halo.addColorStop(.4, "#ce90691b"); halo.addColorStop(1, "#d8a37c00");
  c.fillStyle = halo; c.fillRect(-48, -48, 96, 96);
  c.save(); c.strokeStyle = "#ffe4b94d"; c.lineWidth = 2.2; c.shadowBlur = 5; c.shadowColor = "#f0c39999";
  c.beginPath(); c.ellipse(0, .5, 21, 19, 0, Math.PI + .12, TAU - .12); c.stroke(); c.restore();
  // The rear disk bends above and below the shadow. Multiple narrow fibers avoid a solid neon hoop.
  for (let i = 0; i < 22; i++) {
    const r = 17 + i * .27, fade = Math.sin((i + 1) / 24 * Math.PI);
    c.strokeStyle = i < 7 ? `rgba(255,239,214,${.38 * fade})` : `rgba(234,191,141,${.23 * fade})`;
    c.lineWidth = .65;
    c.beginPath(); c.ellipse(0, .5, r * 1.13, r, 0, Math.PI + .12, TAU - .12); c.stroke();
    c.globalAlpha = .36;
    c.beginPath(); c.ellipse(0, -.5, r * 1.06, r * .77, 0, .1, Math.PI - .1); c.stroke(); c.globalAlpha = 1;
  }
  const shadow = c.createRadialGradient(0, 0, 12, 0, 0, 16.8);
  shadow.addColorStop(0, "#020508"); shadow.addColorStop(.84, "#020508"); shadow.addColorStop(1, "#02050800");
  c.fillStyle = shadow; c.beginPath(); c.arc(0, 0, 16.8, 0, TAU); c.fill();
  c.strokeStyle = "#e9cba064"; c.lineWidth = .55; c.beginPath(); c.arc(0, 0, 15.3, Math.PI * 1.08, TAU * .97); c.stroke();
  const doppler = layer.context.createLinearGradient(14, 51, 146, 51);
  doppler.addColorStop(0, "#01040880"); doppler.addColorStop(.4, "#01040836"); doppler.addColorStop(.7, "#01040800"); doppler.addColorStop(1, "#01040818");
  let lastTime = NaN, priority = 1;
  const drawDisk = (time: number) => {
    const c = layer.context;
    c.save(); c.scale(1, .26); c.rotate(time * .075); c.drawImage(disk.image, -65, -65, 130, 130); c.restore();
  };
  return {
    canvas: layer.image,
    debrisCanvas: debris.canvas,
    render(time: number, reduced: boolean, event?: TidalDisruption, economy = false, subdued = false) {
      const phase = reduced ? 0 : time;
      if (phase === lastTime) return false;
      const delta = Number.isFinite(lastTime) ? Math.max(0, Math.min(.1, phase - lastTime)) : 0;
      priority += ((subdued ? .5 : 1) - priority) * (1 - Math.exp(-delta * 3));
      lastTime = phase;
      const heat = reduced || !event ? 0 : disruptionPhase(event.age).heat * priority;
      debris.render(reduced ? undefined : event, economy, priority);
      const c = layer.context; c.clearRect(0, 0, WIDTH, HEIGHT);
      c.save(); c.translate(80, 51); c.rotate(-.16); drawDisk(phase); c.restore();
      c.drawImage(lens.image, 0, 0, WIDTH, HEIGHT);
      // Only the near half is in front of the central shadow. The center itself stays dark.
      c.save(); c.translate(80, 51); c.rotate(-.16);
      c.beginPath(); c.rect(-70, 0, 140, 28); c.clip(); drawDisk(phase);
      c.globalCompositeOperation = "source-atop"; c.fillStyle = doppler; c.fillRect(-68, 0, 136, 28);
      c.restore();
      if (heat > 0) {
        c.save(); c.translate(80, 51); c.rotate(-.16); c.globalCompositeOperation = "lighter";
        c.save(); c.beginPath(); c.rect(-70, 0, 140, 28); c.clip();
        c.globalAlpha = heat * .6; drawDisk(phase * 1.4); c.restore();
        c.globalAlpha = heat * .48; c.strokeStyle = "#fff2d4"; c.lineWidth = .8;
        c.beginPath(); c.ellipse(0, 0, 18, 18, 0, Math.PI * 1.03, TAU); c.stroke(); c.restore();
      }
      return true;
    },
    dispose() { debris.dispose(); for (const image of [layer.image, disk.image, lens.image]) { image.width = 1; image.height = 1; } },
  };
}
