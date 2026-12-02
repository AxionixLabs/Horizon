export interface AuthUser { id: string; username: string; displayName: string; roles: readonly string[]; personnelUserId?: string; passwordChangeRequired?: boolean; }
export interface AuthSnapshot { loading: boolean; error?: string; user?: AuthUser; permissions: readonly string[]; groups: readonly string[]; }
const signedOut: AuthSnapshot = { loading: false, permissions: [], groups: [] };
const strings = (value: unknown): value is string[] => Array.isArray(value) && value.every(item => typeof item === "string");

export function parseAuthSnapshot(value: unknown): AuthSnapshot {
  if (!value || typeof value !== "object" || !("permissions" in value) || !strings(value.permissions)
    || !("groups" in value) || !strings(value.groups) || !("user" in value)) throw new Error("认证服务返回的数据无效");
  if (value.user === null) return signedOut;
  const user = value.user;
  if (!user || typeof user !== "object" || !("id" in user) || typeof user.id !== "string"
    || !("username" in user) || typeof user.username !== "string" || !("displayName" in user) || typeof user.displayName !== "string"
    || !("roles" in user) || !strings(user.roles)) throw new Error("认证服务返回的数据无效");
  return { loading: false, user: { id: user.id, username: user.username, displayName: user.displayName, roles: user.roles,
    ...("personnelUserId" in user && typeof user.personnelUserId === "string" ? { personnelUserId: user.personnelUserId } : {}),
    passwordChangeRequired: "passwordChangeRequired" in user && user.passwordChangeRequired === true }, permissions: value.permissions, groups: value.groups };
}

/** One session snapshot for every permission gate. Background failures preserve
 * the current workspace; cancelled reads cannot revive an earlier identity. */
export function createAuthSession(read: (signal: AbortSignal) => Promise<unknown>) {
  let snapshot: AuthSnapshot = { ...signedOut, loading: true };
  const listeners = new Set<() => void>();
  let pending: { controller: AbortController; promise: Promise<void> } | undefined;
  const publish = (next: AuthSnapshot) => {
    if (JSON.stringify(next) === JSON.stringify(snapshot)) return;
    snapshot = next;
    listeners.forEach(listener => listener());
  };
  const cancel = () => { pending?.controller.abort(); pending = undefined; };
  return {
    getSnapshot: () => snapshot,
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    cancel,
    clear() { cancel(); publish(signedOut); },
    accept(value: unknown) { const next = parseAuthSnapshot(value); cancel(); publish(next); },
    refresh(force = false): Promise<void> {
      if (force) cancel();
      if (pending) return pending.promise;
      const controller = new AbortController();
      const promise = Promise.resolve().then(() => read(controller.signal)).then(value => {
        if (!controller.signal.aborted) publish(parseAuthSnapshot(value));
      }).catch((error: unknown) => {
        if (controller.signal.aborted) return;
        if (!snapshot.user) publish({ ...signedOut, error: "暂时无法验证登录状态，请重试。" });
        throw error;
      }).finally(() => { if (pending?.controller === controller) pending = undefined; });
      pending = { controller, promise };
      return promise;
    },
  };
}
