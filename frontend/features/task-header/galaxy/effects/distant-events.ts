import { variation } from "./variation.js";

export type DistantEventKind = "wanderer" | "echo";
export interface DistantEvent {
  readonly kind: DistantEventKind;
  readonly seed: number;
  readonly startTime: number;
  readonly duration: number;
  age: number;
}

/** One scene-wide visit, driven exclusively by the engine's visible animation time. */
export class DistantEvents {
  private time = 0;
  private serial = 0;
  private next: Record<DistantEventKind, number>;
  private current: DistantEvent | undefined;
  constructor(private readonly seed: number) {
    this.next = { wanderer: 35 + variation(seed, 0) * 30, echo: 140 + variation(seed, 1) * 100 };
  }
  update(delta: number, visible: boolean, moving: boolean, busy: boolean, reducedMotion: boolean) {
    if (!visible || reducedMotion) { this.current = undefined; return; }
    if (!moving) return;
    this.time += Math.max(0, Math.min(.1, delta));
    if (this.current) {
      this.current.age = this.time - this.current.startTime;
      if (this.current.age < this.current.duration) return;
      this.current = undefined;
    }
    if (busy) return;
    const kind = this.next.wanderer < this.next.echo ? "wanderer" : "echo";
    if (this.time < this.next[kind]) return;
    const seed = Math.floor(variation(this.seed, ++this.serial + 2) * 2147483647);
    this.current = { kind, seed, startTime: this.time, age: 0, duration: kind === "wanderer" ? 16 + variation(seed, 0) * 12 : 14 + variation(seed, 0) * 8 };
    this.next[kind] = this.time + (kind === "wanderer" ? 120 + variation(seed, 1) * 120 : 240 + variation(seed, 1) * 240);
  }
  get event() { return this.current; }
  clear() { this.current = undefined; }
}
