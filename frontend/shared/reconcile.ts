/** JSON snapshots retain unchanged identities, including entities moved in an array. */
export function reconcile<T>(previous: T, next: T): T {
  if (Object.is(previous, next)) return previous;
  if (!previous || !next || typeof previous !== "object" || typeof next !== "object") return next;
  if (Array.isArray(previous) && Array.isArray(next)) {
    const byId = new Map(previous.filter(item => item && typeof item === "object" && typeof item.id === "string").map(item => [item.id, item]));
    const values = next.map((item, index) => reconcile(item && typeof item === "object" && typeof item.id === "string" ? byId.get(item.id) : previous[index], item));
    return (values.length === previous.length && values.every((item, index) => item === previous[index]) ? previous : values) as T;
  }
  if (Array.isArray(previous) || Array.isArray(next)) return next;
  const before = previous as Record<string, unknown>, after = next as Record<string, unknown>;
  const result = Object.fromEntries(Object.entries(after).map(([key, value]) => [key, reconcile(before[key], value)]));
  return (Object.keys(before).length === Object.keys(after).length && Object.keys(after).every(key => before[key] === result[key]) ? previous : result) as T;
}
