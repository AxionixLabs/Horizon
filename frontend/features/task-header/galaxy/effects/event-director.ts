import type { EffectBody } from "./types.js";
import { STORM_CADENCE } from "./storm-profile.js";
import { ambientCandidates,weightedCandidate,AMBIENT_DURATION } from "./ambient-policy.js";
import { DistantEvents } from "./distant-events.js";
import { TidalDisruptions } from "./tidal-disruption.js";
import { AmbientCadence } from "./ambient-cadence.js";
import type { SupernovaField } from "./supernova.js";

export type CosmicEventKind = "storm" | "comet" | "flare" | "dust" | "spokes" | "meteor" | "lightning" | "collision" | "glint" | "clouds" | "probe";
export interface CosmicEvent {
  readonly kind: CosmicEventKind; readonly systemId: string; readonly bodyId?: string;
  readonly startTime: number; readonly duration: number; readonly seed: number; readonly angle: number;
  age: number;
}
export interface EventSource { readonly id: string; readonly time: number; readonly available: boolean; readonly visible?: boolean; readonly orbits?: readonly number[]; readonly bodies: readonly Pick<EffectBody, "id" | "readyCount" | "hasRing" | "material" | "ocean" | "hasLogo">[] }

/** Scene-wide concurrency, task priority and seeded variation; no wall-clock timers. */
export class EventDirector {
  private state: number;
  private clock = 0;
  private nextStorm = 0;
  private nextComet = 7;
  private nextWeak = 3;
  private previousTarget = "";
  private previousHost = "";
  private previousWeakHost = "";
  private previousWeak = new Map<string,CosmicEventKind>();
  private cooldowns = new Map<string, number>();
  private distant: DistantEvents;
  private tidal: TidalDisruptions;
  private cadence: AmbientCadence;
  private active: CosmicEvent[] = [];
  constructor(seed: number) { this.state = seed >>> 0 || 1; this.nextComet = 6 + this.random()*7; this.distant = new DistantEvents(seed); this.tidal = new TidalDisruptions(seed); this.cadence = new AmbientCadence(seed); }
  private random() { let n = this.state; n ^= n << 13; n ^= n >>> 17; n ^= n << 5; this.state = n >>> 0; return this.state / 4294967296; }
  private start(kind: CosmicEventKind, source: EventSource, duration: number, bodyId?: string) {
    const event = { kind, systemId: source.id, bodyId, startTime: source.time, age: 0, duration, seed: Math.floor(this.random()*2147483647), angle: this.random()*Math.PI*2 };
    this.active.push(event); return event;
  }
  update(sources: readonly EventSource[], elapsed: number, economy: boolean, reducedMotion: boolean, ambientActive = true, blackHoleActive = ambientActive && sources.some(source => source.available), field?: () => SupernovaField) {
    this.clock += Math.max(0, Math.min(.1, elapsed));
    this.cadence.advance(elapsed, !reducedMotion && (blackHoleActive || ambientActive && sources.some(source => source.available)));
    const ids = new Set(sources.map(source => source.id));
    for (const key of this.cooldowns.keys()) if (!ids.has(key.split("/")[0]!)) this.cooldowns.delete(key);
    for (const id of this.previousWeak.keys()) if (!ids.has(id)) this.previousWeak.delete(id);
    const hadStorm = this.active.some(event => event.kind === "storm");
    this.active = this.active.filter(event => {
      const source = sources.find(source => source.id === event.systemId);
      if (!source || source.visible === false || event.kind === "storm" && !source.bodies.some(body => body.id === event.bodyId && body.readyCount > 0)) return false;
      if(event.bodyId&&event.kind!=="storm"&&!ambientCandidates(source).some(candidate=>candidate.kind===event.kind&&candidate.bodyId===event.bodyId))return false;
      if(event.kind==="collision"&&!ambientCandidates(source).some(candidate=>candidate.kind==="collision"))return false;
      event.age = source.time - event.startTime;
      return event.age >= 0 && event.age < event.duration;
    });
    if (hadStorm && !this.active.some(event => event.kind === "storm")) this.nextStorm = this.clock + STORM_CADENCE.rest[0] + this.random()*(STORM_CADENCE.rest[1]-STORM_CADENCE.rest[0]);
    const readySignal = sources.some(source => source.bodies.some(body => body.readyCount > 0));
    const strongBusy = readySignal && this.clock >= this.nextStorm || this.active.some(event => event.kind === "storm" || event.kind === "comet");
    const majorActive = () => Boolean(this.tidal.event || this.distant.event || this.active.some(event => event.kind === "comet"));
    const hadMajor = majorActive();
    this.cadence.observeMajor(hadMajor);
    const ambientBusy = strongBusy || hadMajor || !this.cadence.canStartMajor;
    this.tidal.update(elapsed, blackHoleActive && sources.some(source => source.visible !== false), ambientBusy, reducedMotion);
    this.distant.update(elapsed, sources.some(source => source.visible !== false), ambientActive && sources.some(source => source.available), ambientBusy || Boolean(this.tidal.event), reducedMotion, field);
    this.cadence.observeMajor(majorActive());
    if (reducedMotion) { this.active = []; this.nextStorm = this.clock; return; }
    const available = sources.filter(source => source.available);
    if (!available.length) return;
    let strong = this.active.some(event => event.kind === "storm" || event.kind === "comet");
    if (!strong && this.clock >= this.nextStorm) {
      const targets = available.flatMap(source => source.bodies.filter(body => body.readyCount > 0).map(body => ({ source, body, key: `${source.id}/${body.id}` }))).sort((a,b) => a.key.localeCompare(b.key));
      const target = targets.find(target => target.key > this.previousTarget) ?? targets[0];
      if (target) {
        // A business signal replaces ambient events on its own host.
        this.active = this.active.filter(event => event.systemId !== target.source.id);
        this.start("storm", target.source, STORM_CADENCE.active[0] + this.random()*(STORM_CADENCE.active[1]-STORM_CADENCE.active[0]), target.body.id); this.previousTarget = target.key;
        this.nextStorm = Infinity; strong = true;
      }
    }
    const free = () => available.filter(source => !this.active.some(event => event.systemId === source.id));
    if (ambientActive && this.cadence.canStartMajor && !strong && !majorActive() && this.cadence.now >= this.nextComet) {
      const hosts = free(), varied = hosts.filter(source => source.id !== this.previousHost), options = varied.length ? varied : hosts;
      const host = options[Math.floor(this.random()*options.length)];
      const pending = available.some(source => source.bodies.some(body => body.readyCount > 0));
      const duration = pending ? 4.2 + this.random()*1.8 : 7 + this.random()*2;
      // Decorative visits must fit inside the business signal's rest window.
      if (host && (!pending || this.clock + duration < this.nextStorm)) {
        this.start("comet", host, duration); this.previousHost = host.id; this.nextComet = this.cadence.now + 24 + this.random()*22;
        this.cadence.observeMajor(true);
      } else if (pending) this.nextComet = this.cadence.now + Math.max(.1, this.nextStorm - this.clock);
    }
    let weakCount = this.active.filter(event => event.kind !== "storm" && event.kind !== "comet").length;
    if (economy && weakCount > 1) { let retained = false; this.active = this.active.filter(event => {
      if (event.kind === "storm" || event.kind === "comet") return true;
      if (retained) return false; retained = true; return true;
    });weakCount=1; }
    if (!ambientActive || !this.cadence.canStart || majorActive()) return;
    if (this.cadence.now >= this.nextWeak && weakCount < (economy ? 1 : 2)) {
      const kinds = new Set(this.active.map(event => event.kind));
      const hosts = free().map(host => ({ host, candidates: ambientCandidates(host, this.previousWeak.get(host.id)).filter(candidate =>
        !kinds.has(candidate.kind) && (!strong || !["flare", "meteor", "lightning", "collision"].includes(candidate.kind))
        && this.cadence.now >= (this.cooldowns.get(`${host.id}/${candidate.kind}`) ?? (candidate.kind === "probe" ? 45 : 0))) })).filter(item => item.candidates.length);
      const varied = hosts.filter(item => item.host.id !== this.previousWeakHost), options = varied.length ? varied : hosts;
      const selected = options[Math.floor(this.random()*options.length)];
      if (selected) {
        const { host, candidates } = selected;
        const choice=weightedCandidate(candidates,this.random());
        if(choice){
          const range=AMBIENT_DURATION[choice.kind], duration=range[0]+this.random()*(range[1]-range[0]);
          this.start(choice.kind,host,duration,choice.bodyId);this.previousWeak.set(host.id,choice.kind);this.previousWeakHost=host.id;
          this.cooldowns.set(`${host.id}/${choice.kind}`, this.cadence.now + duration + (choice.kind === "probe" ? 180 + this.random()*120 : choice.kind === "clouds" ? 40 + this.random()*30 : 18 + this.random()*20));
        }
        this.nextWeak = this.cadence.now + 3 + this.random()*6;
      }
    }
  }
  forSystem(id: string) { return this.active.filter(event => event.systemId === id); }
  get events(): readonly CosmicEvent[] { return this.active; }
  get distantEvent() { return this.distant.event; }
  get distantRemnants() { return this.distant.nebulae; }
  get tidalEvent() { return this.tidal.event; }
  clear() { this.active = []; this.distant.clear(); this.tidal.clear(); this.cooldowns.clear(); this.previousWeak.clear(); }
}

export function sessionEventSeed() {
  try {
    const saved = sessionStorage.getItem("galaxy:event-seed");
    if (saved && /^\d+$/.test(saved)) return Number(saved) >>> 0;
    const seed = crypto.getRandomValues(new Uint32Array(1))[0]!;
    sessionStorage.setItem("galaxy:event-seed", String(seed)); return seed;
  } catch { return Math.floor(Math.random()*4294967296); }
}
