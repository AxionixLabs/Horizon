import { variation } from "./variation.js";

export const SUPERNOVA_STYLES = ["shell", "filament", "bipolar", "ring"] as const;
export type SupernovaStyle = typeof SUPERNOVA_STYLES[number];
export interface SupernovaField {
  readonly width: number; readonly height: number;
  readonly obstacles: readonly { readonly x: number; readonly y: number; readonly radius: number }[];
}
export interface SupernovaDesign {
  readonly style: SupernovaStyle; readonly palette: number;
  readonly x: number; readonly y: number; readonly scale: number;
  readonly angle: number; readonly aspect: number; readonly asymmetry: number;
  readonly phase: number; readonly remnantLife: number; readonly pulsar: boolean;
}
export interface SupernovaVisit {
  readonly kind: "supernova"; readonly seed: number; readonly design: SupernovaDesign;
  readonly startTime: number; readonly duration: number;
  age: number;
  /** Retire an old remnant gradually before a third one can arrive. */
  retireAge?: number;
}
export const smooth = (from: number, to: number, value: number) => {
  const t = Math.max(0, Math.min(1, (value - from) / (to - from)));
  return t * t * (3 - 2 * t);
};
// Keep a distant angular footprint even when the header is expanded to a large screen.
export const supernovaRadius = (width: number, height: number, scale: number) => Math.min(width * .18, height * .26, 190) * scale;

/** A readable local buildup: swelling envelope, inward collapse, then a compact blue-white core. */
export function supernovaPrelude(event: SupernovaVisit) {
  const t = Math.max(0, event.age / event.duration), swell = smooth(.025, .105, t);
  const collapse = smooth(.115, .168, t), cool = smooth(.125, .178, t);
  const beat = .5 + .32 * Math.sin(t * 92 + t * t * 180 + event.design.phase)
    + .18 * Math.sin(t * 151 - event.design.phase);
  return { visible: smooth(0, .045, t) * (1 - smooth(.18, .245, t)), swell, collapse, cool, beat,
    radius: (1 + swell * .9 + swell * beat * .16) * (1 - collapse * .78),
    corona: smooth(.02, .07, t) * (1 - smooth(.12, .173, t)),
    infall: smooth(.108, .137, t) * (1 - smooth(.17, .195, t)),
    hush: smooth(.135, .165, t) * (1 - smooth(.175, .205, t)) };
}

const EVOLUTION = {
  shell: { speed: 5.2, delay: .045, cloud: [.28, .78], fade: .48, shock: .72 },
  filament: { speed: 3.5, delay: .09, cloud: [.30, .88], fade: .56, shock: .86 },
  bipolar: { speed: 4.2, delay: .07, cloud: [.27, .84], fade: .52, shock: .78 },
  ring: { speed: 3.9, delay: .12, cloud: [.32, .90], fade: .62, shock: .90 },
} as const;

/** Cached per fragment: staggered launch, differential speed and bounded angular deflection. */
export function supernovaEjectaTraits(seed: number, index: number, style: SupernovaStyle) {
  const profile = EVOLUTION[style];
  return { delay: .18 + variation(seed, 900 + index) * profile.delay,
    speed: profile.speed * (.62 + variation(seed, 960 + index) * .65),
    turn: (variation(seed, 1020 + index) - .5) * .32, fade: profile.fade };
}
export function supernovaEjectaPhase(age: number, duration: number, traits: ReturnType<typeof supernovaEjectaTraits>) {
  const t = Math.max(0, age / duration), travel = Math.max(0, t - traits.delay);
  return { expansion: 1 - Math.exp(-traits.speed * travel),
    opacity: smooth(traits.delay, traits.delay + .07, t) * (1 - smooth(traits.fade, 1, t)),
    turn: traits.turn * smooth(traits.delay, .85, t) };
}

/** Separate material flows, evaluated from absolute age so inspection never rerolls or advances them. */
export function supernovaFlow(event: SupernovaVisit, layer: number) {
  const age = Math.max(0, event.age), t = age / event.duration;
  const formed = smooth(.35, .95, t), offset = event.design.phase + layer * 1.9;
  const erosion = smooth(event.duration * .7, event.duration + event.design.remnantLife * .9, age);
  return { x: Math.sin(age * (.043 + layer * .009) + offset) * .016 * formed,
    y: Math.cos(age * (.037 + layer * .006) - offset) * .012 * formed,
    angle: Math.sin(age * .027 + offset) * .038 * formed * (layer === 2 ? -1 : 1),
    shear: Math.sin(age * .033 - offset) * .025 * formed,
    spread: 1 + erosion * (layer === 0 ? .13 : .025), erosion };
}

/** Score once against scene geometry; camera motion and sorting never relocate an ongoing explosion. */
export function createSupernova(seed: number, previous?: SupernovaDesign, field?: SupernovaField): SupernovaDesign {
  const styles = SUPERNOVA_STYLES.filter(style => style !== previous?.style);
  const width = field?.width || 1080, height = field?.height || 600;
  let x = .5, y = .5, score = -Infinity;
  const scale = .84 + variation(seed, 301) * .25, radius = supernovaRadius(width, height, scale);
  const marginX = radius * .94 / width, marginY = radius * .94 / height;
  for (let i = 0; i < 40; i++) {
    const px = marginX + variation(seed, 310 + i * 2) * (1 - marginX * 2);
    const py = marginY + variation(seed, 311 + i * 2) * (1 - marginY * 2);
    let clearance = Math.min(width, height);
    for (const obstacle of field?.obstacles ?? []) clearance = Math.min(clearance, Math.hypot(px * width - obstacle.x, py * height - obstacle.y) - obstacle.radius);
    if (previous) clearance = Math.min(clearance, Math.hypot((px - previous.x) * width, (py - previous.y) * height) * .8);
    if (clearance > score) { x = px; y = py; score = clearance; }
  }
  return { style: styles[Math.floor(variation(seed, 300) * styles.length)]!, palette: Math.floor(variation(seed, 302) * 4), x, y,
    scale: scale * Math.max(.65, Math.min(1, score / (radius * .85))), angle: variation(seed, 303) * Math.PI * 2,
    aspect: .66 + variation(seed, 304) * .25, asymmetry: .07 + variation(seed, 305) * .14,
    phase: variation(seed, 306) * Math.PI * 2, remnantLife: 120 + variation(seed, 307) * 120, pulsar: variation(seed, 308) > .35 };
}

/** Shared by the gas texture, ejecta and knots: the final cloud inherits the explosion's structure. */
export function supernovaShell(angle: number, design: SupernovaDesign) {
  const ripple = 1 + design.asymmetry * .7 * Math.sin(angle * 3 + design.phase) + .045 * Math.sin(angle * 7 - design.phase);
  const radius = design.style === "bipolar" ? .30 + .39 * Math.abs(Math.cos(angle)) ** 1.6
    : design.style === "filament" ? .57 + .065 * Math.sin(angle * 2 + design.phase)
      : design.style === "ring" ? .46 : .63;
  return radius * ripple;
}

export function supernovaPhase(event: SupernovaVisit) {
  const t = Math.max(0, event.age / event.duration), aftermath = Math.max(0, event.age - event.duration);
  const profile = EVOLUTION[event.design.style];
  const born = smooth(0, .06, t), collapse = smooth(.11, .17, t) * (1 - smooth(.18, .22, t));
  const flash = smooth(.17, .205, t) * (1 - smooth(.215, .32, t));
  const fade = 1 - smooth(event.design.remnantLife * .72, event.design.remnantLife, aftermath);
  const retired = event.retireAge === undefined ? 1 : 1 - smooth(event.retireAge, event.retireAge + 24, event.age);
  return { t, born, collapse, flash, opacity: born * fade * retired,
    expansion: 1 - Math.exp(-profile.speed * Math.max(0, t - .18)),
    ejecta: smooth(.18, .25, t) * (1 - smooth(profile.fade, 1, t)),
    cloud: smooth(profile.cloud[0], profile.cloud[1], t), shock: smooth(.19, .26, t) * (1 - smooth(.4, profile.shock, t)),
    star: born * (1 - smooth(.18, .30, t)), core: smooth(.5, .9, t) * Number(event.design.pulsar) };
}
