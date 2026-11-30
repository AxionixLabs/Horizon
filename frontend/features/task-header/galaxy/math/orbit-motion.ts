const integral = (value: number) => value ** 3 - value ** 4 / 2;
/** Smooth acceleration over 280 ms; its exact integral keeps speed independent of FPS. */
export function advanceOrbit(state: { time: number; gain: number }, elapsedMs: number) {
  const { gain } = state;
  const elapsed = Math.max(0, elapsedMs) / 1000, ramp = Math.min(elapsed, (1 - gain) * .28);
  const next = Math.min(1, gain + elapsed / .28);
  state.time += .28 * (integral(next) - integral(gain)) + elapsed - ramp;
  state.gain = next;
}

export function focusOpacity(value: number, selected: boolean, elapsedMs: number, instant: boolean) {
  const target = selected ? 1 : 0;
  if (instant) return target;
  const step = Math.max(0, elapsedMs) / 150;
  return selected ? Math.min(1, value + step) : Math.max(0, value - step);
}
