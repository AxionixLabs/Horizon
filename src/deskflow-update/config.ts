import { valid } from "semver";

export interface DeskflowUpdateConfig {
  baseUrl: string;
  target: "latest" | "paused" | { version: string; metadataSha256: string };
}

export function loadDeskflowUpdateConfig(env: NodeJS.ProcessEnv = process.env): DeskflowUpdateConfig {
  const raw = env.IRIS_RELEASE_BASE_URL?.trim() || "http://192.168.2.83/iris/releases/";
  const url = URL.parse(raw);
  if (!url || !["http:", "https:"].includes(url.protocol) || url.username || url.password
    || /[?#\\]/.test(raw) || !/^\/[a-zA-Z0-9/_-]*$/.test(url.pathname)) {
    throw new Error("IRIS_RELEASE_BASE_URL must be an HTTP(S) directory without credentials or query");
  }
  if (!url.pathname.endsWith("/")) url.pathname += "/";
  const baseUrl = url.href;
  const target = env.IRIS_UPDATE_TARGET?.trim() || "latest";
  const digest = env.IRIS_UPDATE_METADATA_SHA256?.trim() || "";
  if (target === "latest" || target === "paused") {
    if (digest) throw new Error("IRIS_UPDATE_METADATA_SHA256 requires a fixed IRIS_UPDATE_TARGET");
    return { baseUrl, target };
  }
  const version = target.slice(1);
  if (!/^v\d+\.\d+\.\d+$/.test(target) || valid(version) !== version) {
    throw new Error("IRIS_UPDATE_TARGET must be latest, paused or vX.Y.Z");
  }
  if (!/^[a-f0-9]{64}$/i.test(digest)) throw new Error("IRIS_UPDATE_METADATA_SHA256 is required for fixed versions");
  return { baseUrl, target: { version, metadataSha256: digest.toLowerCase() } };
}
