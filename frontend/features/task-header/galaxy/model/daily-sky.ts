const DAY = 86_400_000, BEIJING_OFFSET = 8 * 3_600_000;

export function beijingDay(timestamp: number): number {
  return Math.floor((timestamp + BEIJING_OFFSET) / DAY);
}

/** Each date has one shared sky. A shuffled bag visits every image before repeating. */
export function dailySkyIndex(day: number, count: number): number {
  if (count < 2) return 0;
  const offset = (day % count + count) % count;
  if (count === 2) return offset;
  const cycle = Math.floor(day / count);
  const bag = (seed: number) => {
    let state = (Math.imul(seed, 2654435761) ^ 0x6a09e667) >>> 0;
    const result = Array.from({ length: count }, (_, i) => i);
    for (let i = count - 1; i > 0; i--) {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      const other = Math.floor(state / 4294967296 * (i + 1));
      [result[i], result[other]] = [result[other]!, result[i]!];
    }
    return result;
  };
  const current = bag(cycle);
  // Swap only the first two: the last item stays stable for the next bag's boundary.
  if (current[0] === bag(cycle - 1)[count - 1]) [current[0], current[1]] = [current[1]!, current[0]!];
  return current[offset]!;
}
