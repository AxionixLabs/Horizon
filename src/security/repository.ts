import { randomUUID } from "node:crypto";
import type { SqlExecutor } from "../storage/database.js";
import type { PermissionKey, RoleKey } from "./types.js";

export interface AuthUser {
  id: string;
  username: string;
  displayName: string;
  personnelUserId?: string;
  passwordHash: string;
  passwordChangeRequired: boolean;
  passwordVersion: number;
  roles: RoleKey[];
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface AuthGroup {
  id: string;
  name: string;
  description: string;
  permissions: PermissionKey[];
  memberIds: string[];
  createdAt: string;
  updatedAt: string;
}

export interface AuthSession {
  id: string;
  tokenHash: string;
  userId: string;
  expiresAt: string;
  revokedAt?: string;
  lastSeenAt: string;
}

export interface PasswordResetRecord {
  id: string;
  userId: string;
  actorId: string;
  username: string;
  actorUsername: string;
  passwordVersion: number;
  createdAt: string;
}

export interface SecurityRepository {
  withLock<T>(run: (repository: SecurityRepository) => Promise<T>): Promise<T>;
  findUserByUsername(username: string): Promise<AuthUser | undefined>;
  findUser(id: string): Promise<AuthUser | undefined>;
  listUsers(): Promise<AuthUser[]>;
  saveUser(user: AuthUser): Promise<void>;
  findPasswordReset(id: string): Promise<PasswordResetRecord | undefined>;
  savePasswordReset(record: PasswordResetRecord): Promise<void>;
  findSession(tokenHash: string): Promise<AuthSession | undefined>;
  saveSession(session: AuthSession): Promise<void>;
  revokeSession(id: string, revokedAt: string): Promise<void>;
  revokeUserSessions(userId: string, revokedAt: string): Promise<void>;
  listGroups(): Promise<AuthGroup[]>;
  findGroup(id: string): Promise<AuthGroup | undefined>;
  saveGroup(group: AuthGroup): Promise<void>;
  deleteGroup(id: string): Promise<void>;
  /** Only persistent deployments can have one-time grants waiting for a new account. */
  takePendingGroup?(seedKey: string, personnelUserId: string): Promise<string | undefined>;
}

export class InMemorySecurityRepository implements SecurityRepository {
  private pending: Promise<unknown> = Promise.resolve();
  withLock<T>(run: (repository: SecurityRepository) => Promise<T>): Promise<T> {
    const result = this.pending.then(async () => {
      const snapshots = [new Map(this.users), new Map(this.sessions), new Map(this.groups), new Map(this.resets)] as const;
      try { return await run(this); }
      catch (error) {
        [this.users, this.sessions, this.groups, this.resets] = snapshots;
        throw error;
      }
    });
    this.pending = result.catch(() => undefined);
    return result;
  }
  private users = new Map<string, AuthUser>();
  private sessions = new Map<string, AuthSession>();
  private groups = new Map<string, AuthGroup>();
  private resets = new Map<string, PasswordResetRecord>();
  async findPasswordReset(id: string) { return this.resets.get(id); }
  async savePasswordReset(record: PasswordResetRecord) { this.resets.set(record.id, record); }
  async findUserByUsername(username: string) { return [...this.users.values()].find(user => user.username === username); }
  async findUser(id: string) { return this.users.get(id); }
  async listUsers() { return [...this.users.values()]; }
  async saveUser(user: AuthUser) { this.users.set(user.id, user); }
  async findSession(tokenHash: string) { return this.sessions.get(tokenHash); }
  async saveSession(session: AuthSession) { this.sessions.set(session.tokenHash, session); }
  async revokeSession(id: string, revokedAt: string) {
    for (const [key, session] of this.sessions) if (session.id === id) this.sessions.set(key, { ...session, revokedAt });
  }
  async revokeUserSessions(userId: string, revokedAt: string) {
    for (const [key, session] of this.sessions) if (session.userId === userId) this.sessions.set(key, { ...session, revokedAt });
  }
  async listGroups() { return [...this.groups.values()]; }
  async findGroup(id: string) { return this.groups.get(id); }
  async saveGroup(group: AuthGroup) { this.groups.set(group.id, group); }
  async deleteGroup(id: string) { this.groups.delete(id); }
}

type UserRow = { id: string; username: string; display_name: string; personnel_user_id: string | null; password_hash: string; password_change_required: boolean; password_version: number; roles: RoleKey[]; active: boolean; created_at: Date; updated_at: Date };
type SessionRow = { id: string; token_hash: string; user_id: string; expires_at: Date; revoked_at: Date | null; last_seen_at: Date };
type GroupRow = { id: string; name: string; description: string; created_at: Date; updated_at: Date };
type PermissionRow = { group_id: string; permission: PermissionKey };
type MemberRow = { group_id: string; user_id: string };

export class PostgresSecurityRepository implements SecurityRepository {
  constructor(private readonly database: SqlExecutor & { withConnection?<T>(run: (client: SqlExecutor) => Promise<T>): Promise<T> }) {}
  async withLock<T>(run: (repository: SecurityRepository) => Promise<T>): Promise<T> {
    if (!this.database.withConnection) throw new Error("Security changes require a transaction connection");
    return this.database.withConnection(async client => {
      await client.query("BEGIN");
      try {
        await client.query("SELECT pg_advisory_xact_lock(742619)");
        const result = await run(new PostgresSecurityRepository(client));
        await client.query("COMMIT");
        return result;
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      }
    });
  }
  private user(row: UserRow): AuthUser { return { id: row.id, username: row.username, displayName: row.display_name, passwordHash: row.password_hash,
    passwordChangeRequired: row.password_change_required, passwordVersion: row.password_version,
    ...(row.personnel_user_id ? { personnelUserId: row.personnel_user_id } : {}),
    roles: Array.isArray(row.roles) ? row.roles : [], active: row.active, createdAt: row.created_at.toISOString(), updatedAt: row.updated_at.toISOString() }; }
  async findUserByUsername(username: string) { const result = await this.database.query<UserRow>("SELECT * FROM auth_users WHERE username = $1 LIMIT 1", [username]); return result.rows[0] ? this.user(result.rows[0]) : undefined; }
  async findUser(id: string) { const result = await this.database.query<UserRow>("SELECT * FROM auth_users WHERE id = $1 LIMIT 1", [id]); return result.rows[0] ? this.user(result.rows[0]) : undefined; }
  async listUsers() { const result = await this.database.query<UserRow>("SELECT * FROM auth_users ORDER BY username"); return result.rows.map(row => this.user(row)); }
  async saveUser(user: AuthUser) {
    await this.database.query("INSERT INTO auth_users (id, username, display_name, password_hash, roles, active, created_at, updated_at, personnel_user_id, password_change_required, password_version) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) ON CONFLICT (id) DO UPDATE SET username=EXCLUDED.username, display_name=EXCLUDED.display_name, password_hash=EXCLUDED.password_hash, roles=EXCLUDED.roles, active=EXCLUDED.active, updated_at=EXCLUDED.updated_at, personnel_user_id=EXCLUDED.personnel_user_id, password_change_required=EXCLUDED.password_change_required, password_version=EXCLUDED.password_version",
      [user.id, user.username, user.displayName, user.passwordHash, user.roles, user.active, user.createdAt, user.updatedAt, user.personnelUserId ?? null, user.passwordChangeRequired, user.passwordVersion]);
  }
  async findPasswordReset(id: string): Promise<PasswordResetRecord | undefined> {
    const result = await this.database.query<{ record: PasswordResetRecord }>("SELECT record FROM auth_password_resets WHERE id = $1", [id]);
    return result.rows[0]?.record;
  }
  async savePasswordReset(record: PasswordResetRecord) {
    await this.database.query("INSERT INTO auth_password_resets (id, user_id, created_at, record) VALUES ($1,$2,$3,$4::jsonb)", [record.id, record.userId, record.createdAt, JSON.stringify(record)]);
  }
  async findSession(tokenHash: string) { const result = await this.database.query<SessionRow>("SELECT * FROM auth_sessions WHERE token_hash = $1 LIMIT 1", [tokenHash]); const row = result.rows[0]; return row ? { id: row.id, tokenHash: row.token_hash, userId: row.user_id, expiresAt: row.expires_at.toISOString(), ...(row.revoked_at ? { revokedAt: row.revoked_at.toISOString() } : {}), lastSeenAt: row.last_seen_at.toISOString() } : undefined; }
  async saveSession(session: AuthSession) { await this.database.query("INSERT INTO auth_sessions (id, token_hash, user_id, expires_at, revoked_at, last_seen_at) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (id) DO UPDATE SET expires_at=EXCLUDED.expires_at, revoked_at=EXCLUDED.revoked_at, last_seen_at=EXCLUDED.last_seen_at", [session.id, session.tokenHash, session.userId, session.expiresAt, session.revokedAt ?? null, session.lastSeenAt]); }
  async revokeSession(id: string, revokedAt: string) { await this.database.query("UPDATE auth_sessions SET revoked_at = $2 WHERE id = $1", [id, revokedAt]); }
  async revokeUserSessions(userId: string, revokedAt: string) { await this.database.query("UPDATE auth_sessions SET revoked_at = $2 WHERE user_id = $1 AND revoked_at IS NULL", [userId, revokedAt]); }
  async listGroups() {
    const groups = await this.database.query<GroupRow>("SELECT * FROM auth_groups ORDER BY name");
    const permissions = await this.database.query<PermissionRow>("SELECT group_id, permission FROM auth_group_permissions");
    const members = await this.database.query<MemberRow>("SELECT group_id, user_id FROM auth_group_members");
    return groups.rows.map(row => ({ id: row.id, name: row.name, description: row.description, permissions: permissions.rows.filter(item => item.group_id === row.id).map(item => item.permission), memberIds: members.rows.filter(item => item.group_id === row.id).map(item => item.user_id), createdAt: row.created_at.toISOString(), updatedAt: row.updated_at.toISOString() }));
  }
  async findGroup(id: string) { return (await this.listGroups()).find(group => group.id === id); }
  async saveGroup(group: AuthGroup) {
    await this.database.query("INSERT INTO auth_groups (id, name, description, created_at, updated_at) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (id) DO UPDATE SET name=EXCLUDED.name, description=EXCLUDED.description, updated_at=EXCLUDED.updated_at", [group.id, group.name, group.description, group.createdAt, group.updatedAt]);
    await this.database.query("DELETE FROM auth_group_permissions WHERE group_id = $1", [group.id]);
    await this.database.query("DELETE FROM auth_group_members WHERE group_id = $1", [group.id]);
    for (const permission of group.permissions) await this.database.query("INSERT INTO auth_group_permissions (group_id, permission) VALUES ($1,$2)", [group.id, permission]);
    for (const userId of group.memberIds) await this.database.query("INSERT INTO auth_group_members (group_id, user_id) VALUES ($1,$2)", [group.id, userId]);
  }
  async deleteGroup(id: string) { await this.database.query("DELETE FROM auth_groups WHERE id = $1", [id]); }
  async takePendingGroup(seedKey: string, personnelUserId: string) {
    // An existing installation with only auth.sql must still be able to create accounts.
    const schema = await this.database.query<{ ready: boolean }>("SELECT to_regclass('auth_group_seeds') IS NOT NULL AS ready");
    if (!schema.rows[0]?.ready) return undefined;
    const result = await this.database.query<{ group_id: string | null }>(
      `UPDATE auth_group_seeds SET pending_personnel_ids = array_remove(pending_personnel_ids, $2)
       WHERE seed_key = $1 AND $2 = ANY(pending_personnel_ids) RETURNING group_id`, [seedKey, personnelUserId]);
    return result.rows[0]?.group_id ?? undefined;
  }
}

export function newAuthUser(input: Omit<AuthUser, "id" | "createdAt" | "updatedAt" | "passwordChangeRequired" | "passwordVersion">): AuthUser { const now = new Date().toISOString(); return { ...input, passwordChangeRequired: false, passwordVersion: 0, id: randomUUID(), createdAt: now, updatedAt: now }; }
