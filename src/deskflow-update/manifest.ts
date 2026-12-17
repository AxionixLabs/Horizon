import { gt, valid } from "semver";

const MAX_RELEASE_NOTES = 20;
const MAX_RELEASE_NOTE_CHARACTERS = 200;
// The Windows client rejects larger update packages.
const MAX_PACKAGE_BYTES = 512 * 1024 * 1024;

export interface DeskflowUpdateManifest {
  latestVersion: string;
  downloadUrl: string;
  sha256: string;
  size?: number;
  mandatory?: boolean;
  releaseNotes?: string[];
}

export type DeskflowUpdateResult = {
  updateAvailable: false;
  latestVersion: string;
} | ({ updateAvailable: true } & DeskflowUpdateManifest);

export class InvalidDeskflowVersion extends Error {
  constructor() { super("currentVersion must be a valid semantic version"); }
}

export class InvalidDeskflowManifest extends Error {
  constructor() { super("DeskFlow update manifest is invalid"); }
}

export interface DeskflowReleaseMetadata extends Omit<DeskflowUpdateManifest, "downloadUrl"> {
  assetName: string;
}

function semanticVersion(value: unknown, error: Error): string {
  if (typeof value !== "string" || valid(value) !== value) throw error;
  return value;
}

function absoluteDownloadUrl(value: unknown): string {
  if (typeof value !== "string" || value.length > 2_048) throw new InvalidDeskflowManifest();
  let url: URL;
  try { url = new URL(value); }
  catch { throw new InvalidDeskflowManifest(); }
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) throw new InvalidDeskflowManifest();
  return url.href;
}

function releaseNotes(value: unknown): string[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.length > MAX_RELEASE_NOTES) throw new InvalidDeskflowManifest();
  return value.map(item => {
    if (typeof item !== "string" || !item.trim() || /[\u0000-\u001f]/.test(item)
      || Array.from(item.trim()).length > MAX_RELEASE_NOTE_CHARACTERS) throw new InvalidDeskflowManifest();
    return item.trim();
  });
}

export function parseDeskflowManifest(value: unknown): DeskflowUpdateManifest {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new InvalidDeskflowManifest();
  const input = value as Record<string, unknown>;
  const allowed = new Set(["latestVersion", "downloadUrl", "sha256", "size", "mandatory", "releaseNotes"]);
  if (Object.keys(input).some(key => !allowed.has(key))) throw new InvalidDeskflowManifest();
  const latestVersion = semanticVersion(input.latestVersion, new InvalidDeskflowManifest());
  const downloadUrl = absoluteDownloadUrl(input.downloadUrl);
  if (typeof input.sha256 !== "string" || !/^[a-f0-9]{64}$/i.test(input.sha256)) {
    throw new InvalidDeskflowManifest();
  }
  if (input.size !== undefined && (!Number.isSafeInteger(input.size) || Number(input.size) < 1
    || Number(input.size) > MAX_PACKAGE_BYTES)) {
    throw new InvalidDeskflowManifest();
  }
  if (input.mandatory !== undefined && typeof input.mandatory !== "boolean") throw new InvalidDeskflowManifest();
  const notes = releaseNotes(input.releaseNotes);
  return { latestVersion, downloadUrl, sha256: input.sha256.toLowerCase(),
    ...(input.size === undefined ? {} : { size: Number(input.size) }),
    ...(input.mandatory === undefined ? {} : { mandatory: input.mandatory }), ...(notes ? { releaseNotes: notes } : {}) };
}

export function parseDeskflowReleaseMetadata(value: unknown, allowLegacyInstaller = true): DeskflowReleaseMetadata {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new InvalidDeskflowManifest();
  const input = value as Record<string, unknown>;
  const allowed = new Set(["updateAvailable", "latestVersion", "downloadUrl", "sha256", "size", "mandatory", "releaseNotes"]);
  if (allowLegacyInstaller) allowed.add("installerFileName");
  if (Object.keys(input).some(key => !allowed.has(key))
    || (input.updateAvailable !== undefined && typeof input.updateAvailable !== "boolean")
    || (input.mandatory !== undefined && typeof input.mandatory !== "boolean")) throw new InvalidDeskflowManifest();
  if (input.installerFileName !== undefined && (typeof input.installerFileName !== "string"
    || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,254}\.exe$/i.test(input.installerFileName))) {
    throw new InvalidDeskflowManifest();
  }
  if (typeof input.downloadUrl !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,254}\.zip$/i.test(input.downloadUrl)) {
    throw new InvalidDeskflowManifest();
  }
  const parsed = parseDeskflowManifest({ latestVersion: input.latestVersion,
    downloadUrl: `https://release.invalid/${input.downloadUrl}`, sha256: input.sha256,
    ...(input.size === undefined ? {} : { size: input.size }),
    ...(input.mandatory === undefined ? {} : { mandatory: input.mandatory }),
    ...(input.releaseNotes === undefined ? {} : { releaseNotes: input.releaseNotes }) });
  return { latestVersion: parsed.latestVersion, assetName: input.downloadUrl, sha256: parsed.sha256,
    ...(parsed.size === undefined ? {} : { size: parsed.size }),
    ...(parsed.mandatory === undefined ? {} : { mandatory: parsed.mandatory }),
    ...(parsed.releaseNotes === undefined ? {} : { releaseNotes: parsed.releaseNotes }) };
}

export function checkDeskflowUpdate(currentVersion: string, manifest?: DeskflowUpdateManifest): DeskflowUpdateResult {
  const current = parseDeskflowCurrentVersion(currentVersion);
  if (!manifest) return { updateAvailable: false, latestVersion: current };
  return gt(manifest.latestVersion, current)
    ? { updateAvailable: true, ...manifest }
    : { updateAvailable: false, latestVersion: manifest.latestVersion };
}

export function parseDeskflowCurrentVersion(value: string): string {
  return semanticVersion(value, new InvalidDeskflowVersion());
}
