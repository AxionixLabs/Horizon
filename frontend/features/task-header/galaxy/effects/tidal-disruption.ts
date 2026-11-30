import { variation } from "./variation.js";

export interface TidalDisruption {
  readonly seed: number;
  readonly duration: number;
  age: number;
}

export function smoothRange(value: number, from: number, to: number) {
  const t = Math.max(0, Math.min(1, (value - from) / (to - from)));
  return t * t * (3 - 2 * t);
}

/** Continuous envelopes, including the last frame: no sudden star disappearance or white flash. */
export function disruptionPhase(age: number) {
  return {
    star: smoothRange(age, 0, 2) * (1 - smoothRange(age, 9, 13)),
    stretch: smoothRange(age, 4, 10),
    stream: smoothRange(age, 5, 10) * (1 - smoothRange(age, 19, 26)),
    heat: smoothRange(age, 9, 15) * (1 - smoothRange(age, 20, 28)),
    jet: smoothRange(age, 13, 16) * (1 - smoothRange(age, 20, 26)),
  };
}

/** Decorative background stars only. This clock cannot change project identities or task signals. */
export class TidalDisruptions {
  private time = 0;
  private serial = 0;
  private next: number;
  private current: TidalDisruption | undefined;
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
    this.current = { seed, duration: 28, age: 0 };
    this.next = this.time + 110 + variation(seed, 1) * 80;
  }
  get event() { return this.current; }
  clear() { this.current = undefined; }
}
