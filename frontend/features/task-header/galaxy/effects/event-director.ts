import type { EffectBody } from "./types.js";
import { STORM_CADENCE } from "./storm-profile.js";
import { ambientCandidates,weightedCandidate,AMBIENT_DURATION } from "./ambient-policy.js";

export type CosmicEventKind = "storm" | "comet" | "flare" | "dust" | "spokes" | "meteor" | "lightning" | "collision";
export interface CosmicEvent {
  readonly kind: CosmicEventKind; readonly systemId: string; readonly bodyId?: string;
  readonly startTime: number; readonly duration: number; readonly seed: number; readonly angle: number;
  age: number;
}
export interface EventSource { readonly id: string; readonly time: number; readonly available: boolean; readonly visible?: boolean; readonly orbits?: readonly number[]; readonly bodies: readonly Pick<EffectBody, "id" | "pendingSignatureCount" | "hasRing" | "material">[] }

/** Scene-wide concurrency, task priority and seeded variation; no wall-clock timers. */
export class EventDirector {
  private state: number;
  private clock = 0;
  private nextStorm = 0;
  private nextComet = 7;
  private nextWeak = 3;
  private previousTarget = "";
  private previousHost = "";
  private previousWeak = new Map<string,CosmicEventKind>();
  private quiet = false;
  private windowEnd = 28;
  private active: CosmicEvent[] = [];
  constructor(seed: number) { this.state = seed >>> 0 || 1; this.nextComet = 6 + this.random()*7; }
  private random() { let n = this.state; n ^= n << 13; n ^= n >>> 17; n ^= n << 5; this.state = n >>> 0; return this.state / 4294967296; }
  private start(kind: CosmicEventKind, source: EventSource, duration: number, bodyId?: string) {
    const event = { kind, systemId: source.id, bodyId, startTime: source.time, age: 0, duration, seed: Math.floor(this.random()*2147483647), angle: this.random()*Math.PI*2 };
    this.active.push(event); return event;
  }
  update(sources: readonly EventSource[], elapsed: number, economy: boolean, reducedMotion: boolean) {
    this.clock += Math.max(0, Math.min(.1, elapsed));
    const hadStorm = this.active.some(event => event.kind === "storm");
    this.active = this.active.filter(event => {
      const source = sources.find(source => source.id === event.systemId);
      if (!source || source.visible === false || event.kind === "storm" && !source.bodies.some(body => body.id === event.bodyId && body.pendingSignatureCount > 0)) return false;
      if(event.bodyId&&event.kind!=="storm"&&!ambientCandidates(source).some(candidate=>candidate.kind===event.kind&&candidate.bodyId===event.bodyId))return false;
      if(event.kind==="collision"&&!ambientCandidates(source).some(candidate=>candidate.kind==="collision"))return false;
      event.age = source.time - event.startTime;
      return event.age >= 0 && event.age < event.duration;
    });
    if (hadStorm && !this.active.some(event => event.kind === "storm")) this.nextStorm = this.clock + STORM_CADENCE.rest[0] + this.random()*(STORM_CADENCE.rest[1]-STORM_CADENCE.rest[0]);
    if (reducedMotion) { this.active = []; this.nextStorm = this.clock; return; }
    const available = sources.filter(source => source.available);
    if (!available.length) return;
    let strong = this.active.some(event => event.kind === "storm" || event.kind === "comet");
    if (!strong && this.clock >= this.nextStorm) {
      const targets = available.flatMap(source => source.bodies.filter(body => body.pendingSignatureCount > 0).map(body => ({ source, body, key: `${source.id}/${body.id}` }))).sort((a,b) => a.key.localeCompare(b.key));
      const target = targets.find(target => target.key > this.previousTarget) ?? targets[0];
      if (target) {
        // A business signal replaces ambient events on its own host.
        this.active = this.active.filter(event => event.systemId !== target.source.id);
        this.start("storm", target.source, STORM_CADENCE.active[0] + this.random()*(STORM_CADENCE.active[1]-STORM_CADENCE.active[0]), target.body.id); this.previousTarget = target.key;
        this.nextStorm = Infinity; strong = true;
      }
    }
    const free = () => available.filter(source => !this.active.some(event => event.systemId === source.id));
    if (!strong && this.clock >= this.nextComet) {
      const hosts = free(), varied = hosts.filter(source => source.id !== this.previousHost), options = varied.length ? varied : hosts;
      const host = options[Math.floor(this.random()*options.length)];
      const pending = available.some(source => source.bodies.some(body => body.pendingSignatureCount > 0));
      const duration = pending ? 4.2 + this.random()*1.8 : 7 + this.random()*2;
      // Decorative visits must fit inside the business signal's rest window.
      if (host && (!pending || this.clock + duration < this.nextStorm)) {
        this.start("comet", host, duration); this.previousHost = host.id; this.nextComet = this.clock + 24 + this.random()*22;
      } else if (pending) this.nextComet = this.nextStorm;
    }
    let weakCount = this.active.filter(event => event.kind !== "storm" && event.kind !== "comet").length;
    if (economy && weakCount > 1) { let retained = false; this.active = this.active.filter(event => {
      if (event.kind === "storm" || event.kind === "comet") return true;
      if (retained) return false; retained = true; return true;
    });weakCount=1; }
    if(this.clock>=this.windowEnd){this.quiet=!this.quiet;this.windowEnd=this.clock+(this.quiet?12+this.random()*10:22+this.random()*16);}
    if(this.quiet)return;
    if (this.clock >= this.nextWeak && weakCount < (economy ? 1 : 2)) {
      const hosts = free(), host = hosts[Math.floor(this.random()*hosts.length)];
      if (host) {
        const choice=weightedCandidate(ambientCandidates(host,this.previousWeak.get(host.id)),this.random());
        if(choice){const range=AMBIENT_DURATION[choice.kind];this.start(choice.kind,host,range[0]+this.random()*(range[1]-range[0]),choice.bodyId);this.previousWeak.set(host.id,choice.kind);}
        this.nextWeak = this.clock + 3 + this.random()*6;
      }
    }
  }
  forSystem(id: string) { return this.active.filter(event => event.systemId === id); }
  get events(): readonly CosmicEvent[] { return this.active; }
  clear() { this.active = []; }
}

export function sessionEventSeed() {
  try {
    const saved = sessionStorage.getItem("galaxy:event-seed");
    if (saved && /^\d+$/.test(saved)) return Number(saved) >>> 0;
    const seed = crypto.getRandomValues(new Uint32Array(1))[0]!;
    sessionStorage.setItem("galaxy:event-seed", String(seed)); return seed;
  } catch { return Math.floor(Math.random()*4294967296); }
}
