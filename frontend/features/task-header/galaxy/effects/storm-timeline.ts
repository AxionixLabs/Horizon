import type { EffectFrame } from "./types.js";
import { STORM_CADENCE } from "./storm-profile.js";

export const STORM_TRAVEL = STORM_CADENCE.travel;
export const smooth = (value: number) => { const t = Math.max(0, Math.min(1, value)); return t * t * (3 - 2 * t); };
export const windEnvelope = (age: number, duration: number) => smooth(age/STORM_CADENCE.charge) * (1-smooth((age-duration+STORM_CADENCE.fade)/STORM_CADENCE.fade));
export const auroraEnvelope = (age: number, duration: number) => smooth((age-STORM_TRAVEL)/.7) * (1-smooth((age-duration+1.1)/1.1));

/** Both wind and aurora read the same scene event, so arrival and glow cannot diverge. */
export function sampleStorm(frame: Pick<EffectFrame, "time" | "bodies" | "reducedMotion" | "events">) {
  const event = frame.events?.find(event => event.kind === "storm");
  const index = frame.reducedMotion ? frame.bodies.findIndex(body => body.pendingSignatureCount > 0) : frame.bodies.findIndex(body => body.id === event?.bodyId && body.pendingSignatureCount > 0);
  return { index, age: frame.reducedMotion ? 3 : event?.age ?? -1, duration: event?.duration ?? 7,
    seed: event?.seed ?? 0, startTime: event?.startTime ?? frame.time };
}
