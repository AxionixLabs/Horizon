import { smooth, supernovaPrelude, type SupernovaVisit } from "../effects/supernova.js";
import { makeLayer } from "./canvas.js";

const TAU = Math.PI * 2;

/** Shared small sprites; all buildup geometry is bounded and follows the event's frozen clock. */
export function createSupernovaPrecursor() {
  const warm = makeLayer(96, 96, 1), cool = makeLayer(96, 96, 1), darkness = makeLayer(128, 128, 1);
  for (const [layer, cold] of [[warm, false], [cool, true]] as const) {
    const pixels = layer.context.createImageData(96, 96);
    for (let y = 0; y < 96; y++) for (let x = 0; x < 96; x++) {
      const u = (x - 47.5) / 46, v = (y - 47.5) / 46, r = Math.hypot(u, v);
      if (r >= 1) continue;
      const surface = .9 + .04 * Math.sin(u * 13 + v * 4 + Math.cos(v * 7) * 2)
        + .035 * Math.sin(v * 11 - u * 6 + Math.sin(u * 9));
      const edge = Math.sqrt(1 - r * r), light = .52 + edge * .48, i = (y * 96 + x) * 4;
      pixels.data[i] = cold ? 180 + edge * 75 : 255;
      pixels.data[i + 1] = cold ? 218 + edge * 37 : 110 + light * surface * 135;
      pixels.data[i + 2] = cold ? 255 : 42 + light * surface * 137;
      pixels.data[i + 3] = 255 * Math.min(1, (1 - r) * 6);
    }
    layer.context.putImageData(pixels, 0, 0);
  }
  const d = darkness.context, shade = d.createRadialGradient(64, 64, 8, 64, 64, 64);
  shade.addColorStop(0, "#02081400"); shade.addColorStop(.35, "#0208149c");
  shade.addColorStop(.65, "#02081465"); shade.addColorStop(1, "#02081400");
  d.fillStyle = shade; d.fillRect(0, 0, 128, 128);
  return {
    draw(c: CanvasRenderingContext2D, event: SupernovaVisit, size: number, alpha: number, economy: boolean,
      core: HTMLCanvasElement, halo: HTMLCanvasElement) {
      const pre = supernovaPrelude(event);
      if (pre.visible <= 0) return;
      const t = Math.max(0, event.age / event.duration), phase = event.design.phase;
      // Readable through brightness and contraction, not a foreground-sized stellar surface.
      const unit = Math.min(2.5, Math.max(1.5, size * .016));
      const radius = unit * pre.radius, outer = unit * (7 + pre.swell * 4) * (1 - pre.collapse * .72);
      const opacity = alpha * pre.visible;
      c.save();
      // Local darkening around the shrinking star gives the final collapse a readable pause.
      const quietRadius = unit * 12;
      c.globalAlpha = opacity * pre.hush * .8;
      c.drawImage(darkness.image, -quietRadius, -quietRadius, quietRadius * 2, quietRadius * 2);
      c.globalAlpha = opacity * (.48 + pre.swell * .36 + pre.beat * .12) * (1 - pre.hush * .72);
      c.drawImage(core, -outer, -outer, outer * 2, outer * 2);
      c.rotate(event.design.angle);
      if (pre.corona > 0) {
        const count = economy ? 6 : 10;
        c.strokeStyle = "#ffd398"; c.lineCap = "round";
        for (let i = 0; i < count; i++) {
          const angle = i / count * TAU + Math.sin(i * 2.1 + phase) * .34;
          const unrest = .5 + .5 * Math.sin(t * (68 + i % 3 * 9) + phase + i * 1.7);
          const reach = radius * (1.6 + unrest * 1.4 + pre.swell * .8);
          const bend = .2 + Math.sin(t * 30 + i) * .18;
          c.save(); c.rotate(angle + t * .8);
          c.beginPath(); c.moveTo(radius * .75, -radius * .20);
          c.bezierCurveTo(reach * .65, -reach * bend, reach * .8, reach * .08, reach, reach * .12);
          c.globalAlpha = opacity * pre.corona * (.08 + unrest * .05); c.lineWidth = unit * .8; c.stroke();
          c.globalAlpha = opacity * pre.corona * (.16 + unrest * .12); c.lineWidth = .5; c.stroke();
          c.globalAlpha = opacity * pre.corona * (.44 + unrest * .2);
          c.drawImage(core, radius * .4, -reach * .36, reach * 1.25, reach * .72);
          c.restore();
        }
        // Two uneven expulsions detach from the unstable envelope before it collapses.
        for (let shell = 0; shell < 2; shell++) {
          const start = .025 + shell * .035, end = .125 + shell * .018;
          const life = smooth(start, start + .025, t) * (1 - smooth(end - .035, end, t));
          if (life <= 0) continue;
          const r = unit * (2.4 + smooth(start, end, t) * 6.8);
          c.beginPath();
          for (let i = 0; i <= 32; i++) {
            const a = i / 32 * TAU, ripple = 1 + Math.sin(a * 3 + phase + shell) * .11;
            const x = Math.cos(a) * r * ripple, y = Math.sin(a) * r * ripple * .8;
            if (i) c.lineTo(x, y); else c.moveTo(x, y);
          }
          c.closePath(); c.globalAlpha = opacity * life * pre.corona * .18; c.lineWidth = .6; c.stroke();
        }
      }
      if (pre.infall > 0) {
        c.strokeStyle = "#b8e7ff"; c.lineWidth = .6; c.lineCap = "round";
        const count = economy ? 6 : 12;
        for (let i = 0; i < count; i++) {
          const wave = (t * 20 + i * .618) % 1, a = i / count * TAU + phase;
          const from = unit * (2 + (1 - wave) * 8) * (1 - pre.collapse * .35);
          const to = Math.max(radius * 1.4, from - unit * 2.6);
          c.globalAlpha = opacity * pre.infall * Math.sin(wave * Math.PI) ** 2 * .65;
          c.beginPath(); c.moveTo(Math.cos(a - .12) * from, Math.sin(a - .12) * from * .8);
          c.quadraticCurveTo(Math.cos(a) * from * .7, Math.sin(a) * from * .7 * .8,
            Math.cos(a + .13) * to, Math.sin(a + .13) * to * .8); c.stroke();
        }
      }
      c.rotate(t * (1.2 + pre.swell * 2));
      c.globalAlpha = opacity; c.drawImage(warm.image, -radius, -radius, radius * 2, radius * 2);
      c.globalAlpha = opacity * pre.cool; c.drawImage(cool.image, -radius, -radius, radius * 2, radius * 2);
      c.globalAlpha = opacity * pre.cool * .9;
      c.drawImage(halo, -radius * 3.8, -radius * 3.8, radius * 7.6, radius * 7.6);
      c.restore();
    },
    dispose() { for (const layer of [warm, cool, darkness]) layer.image.width = layer.image.height = 1; },
  };
}
