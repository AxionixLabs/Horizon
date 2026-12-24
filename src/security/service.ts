import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { ApiPrincipal, ApiRequest, ApiResponse, RequestAuthenticator, ResolvedApiRoute } from "../core/http-routes.js";
import type { AuthConfig } from "./auth-config.js";
import { hashPassword, verifyPassword } from "./password.js";
import { InMemorySecurityRepository, newAuthUser, type AuthGroup, type AuthUser, type SecurityRepository } from "./repository.js";
import { GROUP_PERMISSION_KEYS, hasPermission, isPermission, isRole, rolePermissions, type PermissionKey, type RoleKey } from "./types.js";
import { accountUsernameForPerson, type AccountUsernamePerson } from "./account-username.js";

// Sessions have a foreign key to auth_users. Reserve an identity outside the
// personnel username alphabet so anonymous access never uses a real account.
const VISITOR_ID = "system:asset-guest";
function isVisitor(user: AuthUser): boolean {
  return user.id === VISITOR_ID && user.username === VISITOR_ID && !user.personnelUserId
    && user.active && !user.passwordChangeRequired && user.roles.length === 1 && user.roles[0] === "guest";
}

export class SecurityValidationError extends Error {}
export class SecurityOperationError extends Error {
  constructor(message: string, readonly status: 403 | 409, readonly code: string) { super(message); }
}
export class LoginRejectedError extends Error {
  constructor(readonly limited = false) { super(limited ? "尝试次数过多，请稍后再试" : "用户名或密码不正确"); }
}
export function publicUser(user: AuthUser) {
  return { id: user.id, username: user.username, displayName: user.displayName, roles: user.roles, active: user.active,
    passwordChangeRequired: user.passwordChangeRequired, passwordVersion: user.passwordVersion,
    ...(user.personnelUserId ? { personnelUserId: user.personnelUserId } : {}) };
}
export interface AccountPerson extends AccountUsernamePerson { id: string; userId: string; name: string; enabled: boolean; }
function cookieValue(header: string | string[] | undefined, name: string): string | undefined {
  if (typeof header !== "string") return undefined;
  const value = header.split(";").map(item => item.trim()).find(item => item.startsWith(`${name}=`))?.slice(name.length + 1);
  return value && /^[A-Za-z0-9_-]{43}$/.test(value) ? value : undefined;
}
function tokenHash(token: string): string { return createHash("sha256").update(token).digest("hex"); }
function cleanText(value: string, label: string, max = 160, allowEmpty = false): string {
  if (typeof value !== "string" || (!allowEmpty && !value.trim()) || value.length > max) throw new SecurityValidationError(`${label}无效`);
  return value.trim();
}
function roles(values: readonly unknown[]): RoleKey[] {
  if (values.length !== 1 || !values.every(isRole)) throw new SecurityValidationError("请选择一个有效角色");
  return [...values] as RoleKey[];
}
function permissions(values: readonly unknown[]): PermissionKey[] {
  if (!values.every(value => isPermission(value) && GROUP_PERMISSION_KEYS.includes(value))) throw new SecurityValidationError("包含不可由分组授予的权限");
  const result = new Set(values as PermissionKey[]);
  return [...result];
}

export class SecurityService implements RequestAuthenticator {
  private readonly attempts = new Map<string, { count: number; expires: number }>();
  private readonly dummyHash = hashPassword(randomBytes(32).toString("hex"));
  constructor(readonly config: AuthConfig, readonly repository: SecurityRepository = new InMemorySecurityRepository(),
    private readonly listPersonnel: () => Promise<readonly AccountPerson[]> = async () => []) {}

  async initialize(): Promise<void> {
    const { bootstrapUsername, bootstrapPassword, guestUsername, guestPassword } = this.config;
    await this.repository.withLock(async repository => {
      for (const group of await repository.listGroups()) {
        const remaining = group.permissions.filter(permission => GROUP_PERMISSION_KEYS.includes(permission));
        if (remaining.length !== group.permissions.length) {
          await repository.saveGroup({ ...group, permissions: remaining, updatedAt: new Date().toISOString() });
        }
      }
      // Bootstrap only an empty installation. Changing environment values cannot add administrators.
      if (bootstrapUsername && bootstrapPassword && !(await repository.listUsers()).some(user => user.id !== VISITOR_ID)) {
        await repository.saveUser(newAuthUser({ username: this.username(bootstrapUsername), displayName: bootstrapUsername,
          passwordHash: hashPassword(bootstrapPassword), roles: ["super_admin"], active: true }));
      }
      if (guestUsername && guestPassword && !(await repository.findUserByUsername(this.username(guestUsername)))) {
        await repository.saveUser(newAuthUser({ username: this.username(guestUsername), displayName: "访客",
          passwordHash: hashPassword(guestPassword), roles: ["guest"], active: true }));
      }
    });
  }

  async authenticate(request: Pick<ApiRequest, "method" | "url" | "headers" | "remoteAddress">): Promise<ApiPrincipal | undefined> {
    const raw = cookieValue(request.headers.cookie, this.config.cookieName);
    if (!raw) return undefined;
    const session = await this.repository.findSession(tokenHash(raw));
    if (!session || session.revokedAt || Date.parse(session.expiresAt) <= Date.now()) return undefined;
    return this.resolvePrincipal(session.userId);
  }

  /** Background work resolves current grants instead of retaining a request's permissions. */
  async resolvePrincipal(userId: string): Promise<ApiPrincipal | undefined> {
    const user = await this.repository.findUser(userId);
    if (!user?.active) return undefined;
    if (userId === VISITOR_ID) return isVisitor(user) ? this.principal(user, []) : undefined;
    return this.principal(user, (await this.repository.listGroups()).filter(group => group.memberIds.includes(user.id)));
  }

  authorize(principal: ApiPrincipal | undefined, route: Pick<ResolvedApiRoute, "access" | "requiredPermissions" | "allowPasswordChangeRequired" | "guestAllowed">): ApiResponse | undefined {
    if (!route.access && !route.requiredPermissions?.length) return undefined;
    if (!principal) return { status: 401, body: { error: "请先登录", code: "AUTH_REQUIRED" } };
    if (principal.passwordChangeRequired && !route.allowPasswordChangeRequired) return { status: 403, body: { error: "请先设置新密码", code: "PASSWORD_CHANGE_REQUIRED" } };
    // Visitor accounts are deliberately confined to the asset inventory
    // routes.  Keeping this check in the central authenticator prevents a
    // newly added protected route from accidentally exposing another module.
    if (principal.roles.includes("guest") && route.guestAllowed !== true) {
      return { status: 403, body: { error: "访客账号仅可访问资产管理", code: "GUEST_RESTRICTED" } };
    }
    if ((route.access === "admin" && !principal.roles.some(role => role === "admin" || role === "super_admin"))
      || (route.requiredPermissions ?? []).some(permission => !hasPermission(principal, permission))) {
      return { status: 403, body: { error: "权限不足", code: "FORBIDDEN" } };
    }
    return undefined;
  }

  private principal(user: AuthUser, groups: AuthGroup[]): ApiPrincipal {
    const granted = new Set<string>(rolePermissions(user.roles));
    const effectiveGroups = user.roles.includes("guest") ? [] : groups;
    for (const group of effectiveGroups) for (const permission of group.permissions) {
      if (!GROUP_PERMISSION_KEYS.includes(permission)) continue;
      granted.add(permission);
    }
    return { kind: "user", id: user.id, username: user.username, displayName: user.displayName, ...(user.personnelUserId ? { personnelUserId: user.personnelUserId } : {}),
      roles: user.roles, groups: effectiveGroups.map(group => group.id), permissions: user.passwordChangeRequired ? [] : [...granted], passwordChangeRequired: user.passwordChangeRequired };
  }

  private recordAttempt(keys: string[]): void {
    const timestamp = Date.now();
    for (const [key, value] of this.attempts) if (value.expires <= timestamp) this.attempts.delete(key);
    for (const key of keys) {
      const attempt = this.attempts.get(key);
      if ((attempt?.count ?? 0) >= (key.startsWith("ip:") ? 30 : 10)) throw new LoginRejectedError(true);
      if (!attempt && this.attempts.size >= 10_000) throw new LoginRejectedError(true);
      this.attempts.set(key, { count: (attempt?.count ?? 0) + 1, expires: attempt?.expires ?? timestamp + 15 * 60_000 });
    }
  }

  async login(username: string, password: string, remoteAddress = "unknown") {
    const keys = [`ip:${remoteAddress}`, `user:${username.trim()}`];
    this.recordAttempt(keys);
    // Serialize login with password changes so an old-password login cannot create
    // a fresh session after the password change has revoked existing sessions.
    return this.repository.withLock(async repository => {
      const user = await repository.findUserByUsername(username.trim());
      const valid = verifyPassword(password, user?.passwordHash ?? this.dummyHash);
      if (!valid || !user?.active || user.id === VISITOR_ID) throw new LoginRejectedError();
      keys.forEach(key => this.attempts.delete(key));
      const groups = (await repository.listGroups()).filter(group => group.memberIds.includes(user.id));
      return this.issueSession(repository, user, groups);
    });
  }

  private async issueSession(repository: SecurityRepository, user: AuthUser, groups: AuthGroup[]) {
    const timestamp = Date.now(), raw = randomBytes(32).toString("base64url");
    await repository.saveSession({ id: randomUUID(), tokenHash: tokenHash(raw), userId: user.id,
      expiresAt: new Date(timestamp + this.config.sessionTtlMs).toISOString(), lastSeenAt: new Date(timestamp).toISOString() });
    return { user: publicUser(user), principal: this.principal(user, groups), cookie: this.cookie(raw, Math.floor(this.config.sessionTtlMs / 1000)) };
  }

  /** Creates the deliberately limited visitor session used by the public entry button. */
  async guestLogin(remoteAddress = "unknown") {
    this.recordAttempt([`ip:guest:${remoteAddress}`]);
    return this.repository.withLock(async repository => {
      let user = await repository.findUser(VISITOR_ID);
      if (user && !isVisitor(user)) {
        throw new SecurityOperationError("访客入口暂不可用，请联系管理员", 403, "GUEST_UNAVAILABLE");
      }
      if (!user) {
        user = { ...newAuthUser({ username: VISITOR_ID, displayName: "访客", passwordHash: this.dummyHash,
          roles: ["guest"], active: true }), id: VISITOR_ID };
        await repository.saveUser(user);
      }
      return this.issueSession(repository, user, []);
    });
  }

  async changePassword(userId: string, currentPassword: string, newPassword: string, remoteAddress = "unknown"): Promise<string> {
    if (!newPassword.trim() || newPassword.length < 12 || newPassword.length > 512) throw new SecurityValidationError("新密码长度须为 12 至 512 个字符，不能全为空格");
    if (newPassword === currentPassword) throw new SecurityValidationError("新密码不能与当前密码相同");
    const keys = [`ip:${remoteAddress}`, `password:${userId}`];
    this.recordAttempt(keys);
    await this.repository.withLock(async repository => {
      const user = await repository.findUser(userId);
      const valid = verifyPassword(currentPassword, user?.passwordHash ?? this.dummyHash);
      if (!valid || !user?.active) throw new SecurityValidationError("当前密码不正确");
      const now = new Date().toISOString();
      await repository.saveUser({ ...user, passwordHash: hashPassword(newPassword), passwordChangeRequired: false, passwordVersion: user.passwordVersion + 1, updatedAt: now });
      await repository.revokeUserSessions(user.id, now);
    });
    keys.forEach(key => this.attempts.delete(key));
    return this.cookie("", 0);
  }

  private cookie(value: string, maxAge: number): string {
    return `${this.config.cookieName}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${this.config.secureCookie ? "; Secure" : ""}`;
  }
  async logout(request: Pick<ApiRequest, "headers">): Promise<string> {
    const raw = cookieValue(request.headers.cookie, this.config.cookieName);
    const session = raw ? await this.repository.findSession(tokenHash(raw)) : undefined;
    if (session) await this.repository.revokeSession(session.id, new Date().toISOString());
    return this.cookie("", 0);
  }
  async listGroups() {
    return (await this.repository.listGroups()).map(group => ({ ...group, permissions: group.permissions.filter(value => GROUP_PERMISSION_KEYS.includes(value)) }));
  }
  async listUsers() { return (await this.repository.listUsers()).filter(user => user.id !== VISITOR_ID).map(publicUser); }
  private async resetActor(repository: SecurityRepository, actorId: string) {
    const actor = await repository.findUser(actorId);
    if (!actor?.active || !actor.roles.includes("super_admin") || actor.passwordChangeRequired) throw new SecurityOperationError("仅超级管理员可以重置密码", 403, "FORBIDDEN");
    return actor;
  }
  async resetPassword(actorId: string, userId: string, input: { operationId: string; expectedVersion: number }) {
    if (!/^[a-zA-Z0-9_-]{16,80}$/.test(input.operationId) || !Number.isSafeInteger(input.expectedVersion) || input.expectedVersion < 0) throw new SecurityValidationError("重置请求无效，请重新打开弹框");
    return this.repository.withLock(async repository => {
      const actor = await this.resetActor(repository, actorId);
      if (actor.id === userId) throw new SecurityValidationError("请通过右上角的修改密码更新自己的密码");
      const user = await repository.findUser(userId);
      if (!user || user.id === VISITOR_ID) throw new SecurityValidationError("账号不存在");
      if (await repository.findPasswordReset(input.operationId)) throw new SecurityOperationError("该重置操作已处理，请核对结果", 409, "RESET_ALREADY_APPLIED");
      if (user.passwordVersion !== input.expectedVersion) throw new SecurityOperationError("该账号密码已发生变化，请重新确认后操作", 409, "PASSWORD_VERSION_CONFLICT");
      const temporaryPassword = `Rh9!${randomBytes(15).toString("base64url")}`;
      const now = new Date().toISOString();
      const updated = { ...user, passwordHash: hashPassword(temporaryPassword), passwordChangeRequired: true, passwordVersion: user.passwordVersion + 1, updatedAt: now };
      await repository.saveUser(updated);
      await repository.revokeUserSessions(userId, now);
      await repository.savePasswordReset({ id: input.operationId, userId, actorId, username: user.username, actorUsername: actor.username, passwordVersion: updated.passwordVersion, createdAt: now });
      return { account: publicUser(updated), temporaryPassword };
    });
  }
  async passwordResetStatus(actorId: string, userId: string, operationId: string) {
    return this.repository.withLock(async repository => {
      await this.resetActor(repository, actorId);
      const user = await repository.findUser(userId);
      if (!user || user.id === VISITOR_ID) throw new SecurityValidationError("账号不存在");
      const record = await repository.findPasswordReset(operationId);
      if (record && (record.userId !== userId || record.actorId !== actorId)) throw new SecurityOperationError("无法读取该重置操作", 403, "FORBIDDEN");
      return { applied: Boolean(record), account: publicUser(user) };
    });
  }
  private username(value: string) {
    const name = cleanText(value, "账号", 80);
    if (!/^[\p{Script=Han}A-Za-z0-9_.@·-]+$/u.test(name)) throw new SecurityValidationError("账号支持中文姓名、字母、数字及 . _ @ · -，不能包含空格");
    return name;
  }
  private async assignPendingAssetAdministrator(repository: SecurityRepository, user: AuthUser): Promise<void> {
    if (user.roles.includes("guest")) return;
    const groupId = await repository.takePendingGroup?.("asset-administrators-v1", user.personnelUserId ?? "");
    if (!groupId) return;
    const group = await repository.findGroup(groupId);
    if (group?.name !== "资产管理员" || group.permissions.length !== 2
      || !group.permissions.includes("assets:manage") || !group.permissions.includes("assets:return")) return;
    if (group.memberIds.includes(user.id)) return;
    await repository.saveGroup({ ...group, memberIds: [...group.memberIds, user.id], updatedAt: new Date().toISOString() });
  }
  async createUser(input: { personnelId: string; roles: unknown[] }) {
    const assignedRoles = roles(input.roles);
    return this.repository.withLock(async repository => {
      const person = (await this.listPersonnel()).find(person => person.id === input.personnelId);
      if (!person?.enabled || !person.userId.trim()) throw new SecurityValidationError("请选择已有且已启用的人员");
      const users = await repository.listUsers();
      if (users.some(user => user.personnelUserId === person.userId)) throw new SecurityValidationError("该人员已有账号，请调整现有账号的角色");
      let username: string;
      try { username = this.username(accountUsernameForPerson(person, users.map(user => user.username))); }
      catch (error) { throw error instanceof SecurityValidationError ? error : new SecurityValidationError("人员资料无法生成有效登录账号，请先刷新人员资料"); }
      const initialPassword = `Rh9!${randomBytes(15).toString("base64url")}`;
      const user = newAuthUser({ username, displayName: cleanText(person.name, "姓名", 80), personnelUserId: person.userId,
        passwordHash: hashPassword(initialPassword), roles: assignedRoles, active: true });
      await repository.saveUser(user);
      // Consume only the personnel ID pinned by the deployment, never match a new account by name.
      await this.assignPendingAssetAdministrator(repository, user);
      return { ...publicUser(user), initialPassword };
    });
  }
  async updateUserRoles(id: string, values: readonly unknown[]) {
    const validated = roles(values);
    return this.repository.withLock(async repository => {
      const user = await repository.findUser(id);
      if (!user || user.id === VISITOR_ID) throw new SecurityValidationError("用户不存在");
      if (user.active && user.roles.includes("super_admin") && !validated.includes("super_admin")
        && !(await repository.listUsers()).some(item => item.active && item.roles.includes("super_admin") && item.id !== id)) {
        throw new SecurityValidationError("至少保留一名超级管理员");
      }
      const updated = { ...user, roles: validated, updatedAt: new Date().toISOString() };
      await repository.saveUser(updated);
      await this.assignPendingAssetAdministrator(repository, updated);
      return publicUser(updated);
    });
  }
  async createGroup(name: string, description: string, values: readonly unknown[]): Promise<AuthGroup> {
    const timestamp = new Date().toISOString();
    const group = { id: randomUUID(), name: cleanText(name, "分组名称", 80), description: cleanText(description, "说明", 500, true),
      permissions: permissions(values), memberIds: [], createdAt: timestamp, updatedAt: timestamp };
    return this.repository.withLock(async repository => {
      if ((await repository.listGroups()).some(item => item.name === group.name)) throw new SecurityValidationError("分组名称已存在");
      await repository.saveGroup(group);
      return group;
    });
  }
  async updateGroup(id: string, input: { name?: string; description?: string; permissions?: readonly unknown[]; memberIds?: readonly string[] }): Promise<AuthGroup> {
    return this.repository.withLock(async repository => {
      const group = await repository.findGroup(id);
      if (!group) throw new SecurityValidationError("分组不存在");
      const updated: AuthGroup = { ...group,
        ...(input.name === undefined ? {} : { name: cleanText(input.name, "分组名称", 80) }),
        ...(input.description === undefined ? {} : { description: cleanText(input.description, "说明", 500, true) }),
        permissions: input.permissions === undefined ? group.permissions.filter(value => GROUP_PERMISSION_KEYS.includes(value)) : permissions(input.permissions),
        ...(input.memberIds === undefined ? {} : { memberIds: [...new Set(input.memberIds.map(value => cleanText(value, "成员 ID", 80)))] }),
        updatedAt: new Date().toISOString() };
      if ((await repository.listGroups()).some(item => item.id !== id && item.name === updated.name)) throw new SecurityValidationError("分组名称已存在");
      for (const userId of updated.memberIds) if (userId === VISITOR_ID || !await repository.findUser(userId)) throw new SecurityValidationError("分组成员不存在");
      await repository.saveGroup(updated);
      return updated;
    });
  }
  async deleteGroup(id: string): Promise<void> {
    await this.repository.withLock(async repository => {
      if (!await repository.findGroup(id)) throw new SecurityValidationError("分组不存在");
      await repository.deleteGroup(id);
    });
  }
}
