import { envelope, variation } from "./variation.js";

const TAU = Math.PI * 2;
export interface AccretionWeather {
  eclipse: number;
  shear: number;
  flare: number;
  turbulence: number;
  twist: number;
  bearing: number;
}

/** Smooth seeded noise: identical clock values always reproduce the same sky. */
function drift(time: number, seed: number, channel: number) {
  const cell = Math.floor(time), fraction = time - cell;
  const blend = fraction ** 3 * (fraction * (fraction * 6 - 15) + 10);
  const a = variation(seed + channel, cell), b = variation(seed + channel, cell + 1);
  return a + (b - a) * blend;
}

/** Local weather shares the black-hole clock, without scheduling another major sky event. */
export function accretionWeather(time: number, seed: number): AccretionWeather {
  const clock = Math.max(0, time), slot = Math.floor(clock / 24);
  const episode = Math.floor(variation(seed, slot + 701) * 2147483647);
  const age = clock % 24 - variation(episode, 1) * 4;
  const duration = 14 + variation(episode, 2) * 6;
  const pulse = envelope(age, duration, .3, .38);
  const mode = Math.floor(variation(episode, 3) * 3);
  const turbulence = .3 + drift(clock / 4.7, seed, 42) * .7;
  return {
    eclipse: mode === 0 ? pulse : pulse * .16,
    shear: mode === 1 ? pulse : pulse * .22,
    flare: mode === 2 ? pulse : pulse * .12,
    turbulence,
    twist: (drift(clock / 7.3, seed, 91) - .5) * .75,
    bearing: clock * .11 + drift(clock / 13.7, seed, 149) * TAU,
  };
}
