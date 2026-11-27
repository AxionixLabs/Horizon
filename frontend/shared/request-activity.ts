const listeners = new Set<(active: boolean) => void>();
let writes = 0;
export function beginWrite() {
  if (++writes === 1) listeners.forEach(listener => listener(true));
  return () => { if (--writes === 0) listeners.forEach(listener => listener(false)); };
}
export function subscribeWrites(listener: (active: boolean) => void) {
  listeners.add(listener); if (writes) listener(true);
  return () => { listeners.delete(listener); };
}
