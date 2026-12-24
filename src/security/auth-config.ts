import { PLATFORM_SESSION_COOKIE } from "../branding.js";

export interface AuthConfig {
  sessionTtlMs: number;
  cookieName: string;
  secureCookie: boolean;
  bootstrapUsername?: string;
  bootstrapPassword?: string;
  guestUsername?: string;
  guestPassword?: string;
}

export function loadAuthConfig(env: NodeJS.ProcessEnv = process.env): AuthConfig {
  const rawTtl = env.AUTH_SESSION_TTL_MS?.trim() || "43200000";
  if (!/^\d+$/.test(rawTtl) || !Number.isSafeInteger(Number(rawTtl)) || Number(rawTtl) < 300_000 || Number(rawTtl) > 604_800_000) throw new Error("AUTH_SESSION_TTL_MS must be between 300000 and 604800000 milliseconds");
  const cookieName = env.AUTH_COOKIE_NAME?.trim() || PLATFORM_SESSION_COOKIE;
  if (!/^[A-Za-z0-9_]+$/.test(cookieName)) throw new Error("AUTH_COOKIE_NAME contains invalid characters");
  const bootstrapUsername = env.AUTH_BOOTSTRAP_USERNAME?.trim() || undefined;
  const bootstrapPassword = env.AUTH_BOOTSTRAP_PASSWORD || undefined;
  if (Boolean(bootstrapUsername) !== Boolean(bootstrapPassword)) throw new Error("AUTH_BOOTSTRAP_USERNAME and AUTH_BOOTSTRAP_PASSWORD must be configured together");
  if (bootstrapPassword && (bootstrapPassword.length < 12 || bootstrapPassword.length > 512)) throw new Error("AUTH_BOOTSTRAP_PASSWORD must contain between 12 and 512 characters");
  const guestUsername = env.AUTH_GUEST_USERNAME?.trim() || undefined;
  const guestPassword = env.AUTH_GUEST_PASSWORD || undefined;
  if (Boolean(guestUsername) !== Boolean(guestPassword)) throw new Error("AUTH_GUEST_USERNAME and AUTH_GUEST_PASSWORD must be configured together");
  if (guestPassword && (guestPassword.length < 12 || guestPassword.length > 512)) throw new Error("AUTH_GUEST_PASSWORD must contain between 12 and 512 characters");
  return { sessionTtlMs: Number(rawTtl), cookieName,
    secureCookie: /^(1|true|yes)$/i.test(env.AUTH_SECURE_COOKIE?.trim() ?? "false"),
    ...(bootstrapUsername && bootstrapPassword ? { bootstrapUsername, bootstrapPassword } : {}),
    ...(guestUsername && guestPassword ? { guestUsername, guestPassword } : {}) };
}
