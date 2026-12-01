import { variation } from "./variation.js";

/** Scene-wide breathing room for decoration. Business signals never consult this gate. */
export class AmbientCadence {
  private time = 0;
  private serial = 0;
  private quiet = false;
  private windowEnd = 28;
  private restUntil = 0;
  private majorRestUntil = 0;
  private majorActive = false;
  constructor(private readonly seed: number) {}

  advance(delta: number, moving: boolean) {
    if (!moving) return;
    this.time += Math.max(0, Math.min(.1, delta));
    if (this.time >= this.windowEnd) {
      this.quiet = !this.quiet;
      const random = variation(this.seed, ++this.serial + 300);
      this.windowEnd = this.time + (this.quiet ? 12 + random * 10 : 22 + random * 16);
    }
  }

  observeMajor(active: boolean) {
    if (this.majorActive && !active) {
      this.restUntil = this.time + 4 + variation(this.seed, ++this.serial + 400) * 4;
      // Leave a short opening for local details before another long visit claims the scene.
      this.majorRestUntil = this.restUntil + 6;
    }
    this.majorActive = active;
  }

  get now() { return this.time; }
  get canStart() { return !this.quiet && this.time >= this.restUntil; }
  get canStartMajor() { return this.canStart && this.time >= this.majorRestUntil; }
}
