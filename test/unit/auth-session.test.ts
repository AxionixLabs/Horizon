import assert from "node:assert/strict";
import { it } from "node:test";
import { createAuthSession } from "../../frontend/app/auth-session.js";

const response = (role = "member", id = "one") => ({ user: { id, username: id, displayName: "人员", roles: [role] }, permissions: role === "admin" ? ["task:create", "report:sign"] : ["management:read"], groups: [] });
function deferred() {
  let resolve!: (value: unknown) => void, reject!: (error: unknown) => void;
  const promise = new Promise<unknown>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

it("coalesces permission reads, updates a promoted account and preserves unchanged snapshot identity", async () => {
  const next = deferred(); let reads = 0;
  const session = createAuthSession(async () => { reads++; return next.promise; });
  session.accept(response());
  const first = session.refresh(), second = session.refresh();
  assert.equal(first, second);
  next.resolve(response("admin")); await first;
  assert.equal(reads, 1);
  assert(session.getSnapshot().permissions.includes("task:create"));
  const snapshot = session.getSnapshot();
  await session.refresh();
  assert.equal(session.getSnapshot(), snapshot);
});

it("keeps an authenticated workspace during a network failure but fails closed during initial discovery", async () => {
  const session = createAuthSession(async () => { throw new Error("offline"); });
  await assert.rejects(session.refresh());
  assert.equal(session.getSnapshot().user, undefined);
  assert(session.getSnapshot().error);
  session.accept(response("admin"));
  const snapshot = session.getSnapshot();
  await assert.rejects(session.refresh());
  assert.equal(session.getSnapshot(), snapshot);
});

it("never applies a cancelled elevated read after a newer downgrade, logout or account switch", async () => {
  for (const action of ["downgrade", "logout", "login"] as const) {
    const pending = deferred(); let calls = 0;
    const session = createAuthSession(async () => ++calls === 1 ? pending.promise : response());
    session.accept(response("admin"));
    const stale = session.refresh(); await Promise.resolve();
    if (action === "downgrade") await session.refresh(true);
    else if (action === "logout") session.clear();
    else session.accept(response("member", "two"));
    pending.resolve(response("admin")); await stale;
    assert(!session.getSnapshot().permissions.includes("task:create"));
    assert.equal(session.getSnapshot().user?.id, action === "logout" ? undefined : action === "login" ? "two" : "one");
  }
});

it("ignores failed reads from the previous account and clears grants on a signed-out server response", async () => {
  const pending = deferred();
  const session = createAuthSession(() => pending.promise);
  const stale = session.refresh(); await Promise.resolve();
  session.accept(response("admin", "two"));
  pending.reject(new Error("old request")); await stale;
  assert.equal(session.getSnapshot().user?.id, "two");
  assert.equal(session.getSnapshot().error, undefined);
  session.accept({ user: null, permissions: ["task:create"], groups: ["old"] });
  assert.deepEqual(session.getSnapshot(), { loading: false, permissions: [], groups: [] });
});

it("does not publish malformed permissions or roles", async () => {
  const session = createAuthSession(async () => ({ ...response(), permissions: [null] }));
  await assert.rejects(session.refresh());
  assert.equal(session.getSnapshot().user, undefined);
  assert.throws(() => session.accept({ ...response(), user: { ...response().user, roles: "admin" } }));
});
