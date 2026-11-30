/** Stable event variation; render frames never draw fresh random values. */
export function variation(seed: number, channel: number) {
  let value = Math.imul(seed ^ Math.imul(channel + 1, 0x9e3779b9), 0x85ebca6b);
  value = Math.imul(value ^ value >>> 16, 0xc2b2ae35);
  return ((value ^ value >>> 13) >>> 0) / 4294967296;
}

export function envelope(age: number, duration: number, attack = .2, release = .25) {
  const smooth = (value: number) => { const t = Math.max(0, Math.min(1, value)); return t * t * (3 - 2 * t); };
  return smooth(age / (duration * attack)) * smooth((duration - age) / (duration * release));
}
