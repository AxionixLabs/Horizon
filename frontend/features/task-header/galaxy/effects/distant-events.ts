import { variation } from "./variation.js";
import { createVacuumTransition, type VacuumStyle, type VacuumTransition } from "./vacuum-transition.js";
import { createSupernova, supernovaPhase, type SupernovaDesign, type SupernovaField, type SupernovaVisit } from "./supernova.js";

export type DistantEventKind = "wanderer" | "echo" | "vacuum" | "supernova";
interface DistantVisit {
  readonly seed: number;
  readonly startTime: number;
  readonly duration: number;
  age: number;
}
export type DistantEvent = DistantVisit & ({ readonly kind: "wanderer" | "echo" } | { readonly kind: "vacuum"; readonly transition: VacuumTransition }) | SupernovaVisit;

/** One scene-wide visit, driven exclusively by the engine's visible animation time. */
export class DistantEvents {
  private time = 0;
  private serial = 0;
  private next: Record<DistantEventKind, number>;
  private current: DistantEvent | undefined;
  private previousVacuum: VacuumStyle | undefined;
  private previousSupernova: SupernovaDesign | undefined;
  private remnants: SupernovaVisit[] = [];
  constructor(private readonly seed: number) {
    this.next = { wanderer: 35 + variation(seed, 0) * 30, echo: 140 + variation(seed, 1) * 100,
      vacuum: 60 + variation(seed, 90) * 60, supernova: 60 + variation(seed, 91) * 60 };
  }
  update(delta: number, visible: boolean, moving: boolean, busy: boolean, reducedMotion: boolean, field?: () => SupernovaField) {
    if (!visible || reducedMotion) { this.clear(); return; }
    if (!moving) return;
    this.time += Math.max(0, Math.min(.1, delta));
    this.remnants = this.remnants.filter(remnant => {
      remnant.age = this.time - remnant.startTime;
      return supernovaPhase(remnant).opacity > 0;
    });
    if (this.current) {
      this.current.age = this.time - this.current.startTime;
      if (this.current.age < this.current.duration) return;
      if (this.current.kind === "supernova") this.remnants.push(this.current);
      this.current = undefined;
    }
    if (busy) return;
    const kind = (Object.keys(this.next) as DistantEventKind[]).reduce((first, next) => this.next[first] <= this.next[next] ? first : next);
    if (this.time < this.next[kind]) return;
    const seed = Math.floor(variation(this.seed, ++this.serial + 2) * 2147483647);
    if (kind === "vacuum") {
      const transition = createVacuumTransition(seed, this.previousVacuum);
      this.previousVacuum = transition.style;
      this.current = { kind, seed, transition, startTime: this.time, age: 0, duration: 25 + variation(seed, 0) * 15 };
    } else if (kind === "supernova") {
      const design = createSupernova(seed, this.previousSupernova, field?.());
      this.previousSupernova = design;
      if (this.remnants.length >= 2) this.remnants[0]!.retireAge ??= this.remnants[0]!.age;
      this.current = { kind, seed, design, startTime: this.time, age: 0, duration: 45 + variation(seed, 0) * 15 };
    } else this.current = { kind, seed, startTime: this.time, age: 0, duration: kind === "wanderer" ? 16 + variation(seed, 0) * 12 : 14 + variation(seed, 0) * 8 };
    this.next[kind] = this.time + (kind === "vacuum" || kind === "supernova" ? this.current.duration + 60 + variation(seed, 1) * 60 : kind === "wanderer" ? 120 + variation(seed, 1) * 120 : 240 + variation(seed, 1) * 240);
  }
  get event() { return this.current; }
  get nebulae(): readonly SupernovaVisit[] { return this.remnants; }
  clear() { this.current = undefined; this.remnants = []; }
}
