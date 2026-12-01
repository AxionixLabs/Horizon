import { envelope, variation } from "./variation.js";

export const VACUUM_STYLES = ["bubble", "shear", "fold"] as const;
export type VacuumStyle = typeof VACUUM_STYLES[number];
export interface VacuumTransition {
  readonly style: VacuumStyle;
  readonly palette: number;
  readonly x: number; readonly y: number;
  readonly angle: number; readonly aspect: number;
  readonly ripple: number; readonly phase: number;
  readonly drift: number; readonly pace: number;
}

/** Sample once per encounter. A frozen frame and a resize must retain the same identity. */
export function createVacuumTransition(seed: number, previous?: VacuumStyle): VacuumTransition {
  const styles = VACUUM_STYLES.filter(style => style !== previous);
  const style = styles[Math.floor(variation(seed, 80) * styles.length)]!;
  return { style, palette: Math.floor(variation(seed, 81) * 4),
    x: .18 + variation(seed, 82) * .64, y: .18 + variation(seed, 83) * .64,
    angle: variation(seed, 84) * Math.PI * 2, aspect: (style === "shear" ? .44 : .72) + variation(seed, 85) * .22,
    ripple: .025 + variation(seed, 86) * .045, phase: variation(seed, 87) * Math.PI * 2,
    drift: (variation(seed, 88) - .5) * .15, pace: .85 + variation(seed, 89) * .4 };
}

export function vacuumPhase(age: number, duration: number, transition: VacuumTransition) {
  const progress = Math.max(0, Math.min(1, age / duration));
  const expansion = progress * progress * (3 - 2 * progress);
  return { progress, radius: .018 + .9 * expansion ** transition.pace,
    x: transition.x + Math.cos(transition.angle) * transition.drift * progress,
    y: transition.y + Math.sin(transition.angle) * transition.drift * progress,
    opacity: envelope(age, duration, .18, .3) };
}
