import { variation } from "./variation.js";

export const DISRUPTION_PROFILES = {
  stream: { duration: 32, turns: 7.6, spread: .65, inclination: .24, heat: .6 },
  fan: { duration: 34, turns: 5.1, spread: 3.4, inclination: .42, heat: .9 },
  jet: { duration: 28, turns: 5.9, spread: 1, inclination: .3, heat: 1 },
} as const;
export type DisruptionStyle = keyof typeof DISRUPTION_PROFILES;
export type JetStyle = "pencil" | "knotted" | "precessing";

export interface TidalDisruption {
  readonly seed: number;
  readonly style: DisruptionStyle;
  readonly jetStyle: JetStyle;
  readonly starScale: number;
  readonly duration: number;
  age: number;
}

/** Visual energy stays bounded; this is an illustration, not a stellar mass estimate. */
export function disruptionSize(starScale: number) {
  const size = Math.max(0, Math.min(1, (starScale - .7) / .8));
  return { length: 174 + size * 72, width: .7 + size * .65, brightness: .55 + size * .45,
    fragments: Math.round(18 + size * 18), lifetime: .85 + size * .35 };
}

export function createDisruption(seed: number, style: DisruptionStyle, jetStyle: JetStyle, starScale = .7 + variation(seed, 3) * .8): TidalDisruption {
  const scale = Math.max(.7, Math.min(1.5, starScale));
  return { seed, style, jetStyle, starScale: scale, duration: DISRUPTION_PROFILES[style].duration * disruptionSize(scale).lifetime, age: 0 };
}

export function smoothRange(value: number, from: number, to: number) {
  const t = Math.max(0, Math.min(1, (value - from) / (to - from)));
  return t * t * (3 - 2 * t);
}

/** Continuous envelopes, including the last frame: no sudden star disappearance or white flash. */
export function disruptionPhase(event: TidalDisruption) {
  const profile = DISRUPTION_PROFILES[event.style], age = event.age * 28 / event.duration;
  return {
    star: smoothRange(age, 0, 2) * (1 - smoothRange(age, 9, 13)),
    stretch: smoothRange(age, 4, 10),
    stream: smoothRange(age, 5, 10) * (1 - smoothRange(age, 19, 26)),
    heat: smoothRange(age, 9, 15) * (1 - smoothRange(age, 20, 28)) * profile.heat,
    // Every disruption feeds a burst; star size and jet shape vary its visual energy.
    jet: smoothRange(age, 13, 16) * (1 - smoothRange(age, 20, 26)),
  };
}

/** Decorative background stars only. This clock cannot change project identities or task signals. */
export class TidalDisruptions {
  private time = 0;
  private serial = 0;
  private next: number;
  private current: TidalDisruption | undefined;
  private remaining: DisruptionStyle[] = [];
  private previous: DisruptionStyle | undefined;
  private previousJet: JetStyle | undefined;
  constructor(private readonly seed: number) { this.next = 18 + variation(seed, 31) * 14; }
  update(delta: number, moving: boolean, busy: boolean, reducedMotion: boolean) {
    if (reducedMotion) { this.current = undefined; return; }
    if (!moving) return;
    const elapsed = Math.max(0, Math.min(.1, delta));
    this.time += elapsed;
    if (this.current) {
      this.current.age += elapsed;
      if (this.current.age < this.current.duration) return;
      this.current = undefined;
    }
    if (busy || this.time < this.next) return;
    const seed = Math.floor(variation(this.seed, ++this.serial + 32) * 2147483647);
    if (!this.remaining.length) {
      this.remaining = (Object.keys(DISRUPTION_PROFILES) as DisruptionStyle[])
        .map((style, i) => ({ style, order: variation(seed, i + 200) })).sort((a, b) => a.order - b.order).map(item => item.style);
      if (this.remaining[0] === this.previous) [this.remaining[0], this.remaining[1]] = [this.remaining[1]!, this.remaining[0]!];
    }
    const style = this.remaining.shift()!; this.previous = style;
    const jets = (["pencil", "knotted", "precessing"] as const).filter(jet => jet !== this.previousJet);
    const jetStyle = jets[Math.floor(variation(seed, 206) * jets.length)]!;
    this.previousJet = jetStyle;
    this.current = createDisruption(seed, style, jetStyle);
    this.next = this.time + 110 + variation(seed, 1) * 80;
  }
  get event() { return this.current; }
  clear() { this.current = undefined; }
}
