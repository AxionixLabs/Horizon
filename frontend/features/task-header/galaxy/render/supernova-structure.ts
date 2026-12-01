import { supernovaEjectaTraits, supernovaShell, type SupernovaVisit } from "../effects/supernova.js";
import { variation } from "../effects/variation.js";
import { makeLayer } from "./canvas.js";
import { createSupernovaTexture, SUPERNOVA_PALETTES } from "./supernova-texture.js";

const TAU = Math.PI * 2;

/** Build geometry once; trails start within the expanding gas rather than meeting at the origin. */
export function createSupernovaStructure(event: SupernovaVisit) {
  const { seed, design } = event, palette = SUPERNOVA_PALETTES[design.palette]!;
  const warm = `rgb(${palette.warm.join(",")})`, cool = `rgb(${palette.cool.join(",")})`;
  const puff = makeLayer(64, 64, 1);
  for (let i = 0; i < 18; i++) {
    const x = 14 + variation(seed, 800 + i) * 36, y = 19 + variation(seed, 820 + i) * 26;
    const r = 6 + variation(seed, 840 + i) * 15, color = i % 3 ? palette.warm : palette.cool;
    const gas = puff.context.createRadialGradient(x, y, 0, x, y, r);
    gas.addColorStop(0, `rgba(${color.join(",")},.22)`); gas.addColorStop(.45, `rgba(${color.join(",")},.12)`); gas.addColorStop(1, `rgba(${color.join(",")},0)`);
    puff.context.fillStyle = gas; puff.context.fillRect(0, 0, 64, 64);
  }
  const strands = Array.from({ length: 56 }, (_, i) => {
    const angle = variation(seed, i + 400) * TAU;
    const radius = supernovaShell(angle, design), reach = .64 + variation(seed, i + 460) * .41;
    const path = new Path2D(), cloud = new Path2D();
    const curl = (variation(seed, i + 640) - .5) * 1.3;
    const inner = reach * (.52 + variation(seed, i + 700) * .31);
    for (let j = 0; j <= 12; j++) {
      const t = j / 12, r = radius * (inner + (reach - inner) * t);
      const turn = angle + curl * (1 - t) ** 1.4 + Math.sin(t * 6 + i) * .06 * Math.sin(t * Math.PI);
      const x = Math.cos(turn) * r, y = Math.sin(turn) * r;
      if (j && j !== 7) path.lineTo(x, y); else path.moveTo(x, y);
      const a = angle + curl * (1 - t) + Math.sin(t * 7 + i) * .11 * Math.sin(t * Math.PI);
      const cr = radius * (inner + (reach - inner) * t);
      const cx = Math.cos(a) * cr, cy = Math.sin(a) * cr;
      if (j) cloud.lineTo(cx, cy); else cloud.moveTo(cx, cy);
    }
    return { path, cloud, x: Math.cos(angle) * radius * reach, y: Math.sin(angle) * radius * reach, angle,
      width: .6 + variation(seed, i + 520) * .8, gasSize: .13 + variation(seed, i + 580) * .20,
      traits: supernovaEjectaTraits(seed, i, design.style) };
  });
  const clouds = Array.from({ length: 4 }, () => new Path2D());
  for (let i = 0; i < strands.length; i++) clouds[i % 4]!.addPath(strands[i]!.cloud);
  const shock = new Path2D();
  let open = false;
  for (let i = 0; i <= 128; i++) {
    const angle = i / 128 * TAU, r = supernovaShell(angle, design);
    const gap = Math.sin(angle * 5 + design.phase) + Math.sin(angle * 9 - design.phase) * .5 < -.65;
    const x = Math.cos(angle) * r, y = Math.sin(angle) * r;
    if (open && !gap) shock.lineTo(x, y); else shock.moveTo(x, y);
    open = !gap;
  }
  return { texture: createSupernovaTexture(seed, design), puff: puff.image, warm, cool, strands, clouds, shock,
    lastAge: NaN, readyAge: NaN, priority: 1 };
}
