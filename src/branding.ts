/** Public platform identity, shared by the workspace and standalone report pages. */
export const PLATFORM_BRAND = {
  name: "Horizon",
  slug: "horizon",
  /** Stable technical namespace; keep infrastructure independent of the product brand. */
  namespace: "platform",
  description: "集成工作平台",
  logoUrl: "/management/assets/horizon-v1.svg",
} as const;

/** Stable namespace for generated keys and infrastructure defaults. */
export const PLATFORM_NAMESPACE = PLATFORM_BRAND.namespace;

export const PLATFORM_EVENT_HEADER = "x-platform-event";
export const OVERTIME_ACTOR_HEADER = "x-platform-actor-id";
export const PLATFORM_SESSION_COOKIE = `${PLATFORM_NAMESPACE}_session`;
export const PLATFORM_SUBMISSION_PREFIX = "submission-";
export const PLATFORM_SUBMISSION_LABEL = "Platform submission";

export function platformStorageKey(suffix: string): string {
  return `${PLATFORM_NAMESPACE}.${suffix}`;
}
