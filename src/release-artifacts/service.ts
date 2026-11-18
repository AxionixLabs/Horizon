import { randomUUID } from "node:crypto";
import { stat } from "node:fs/promises";
import { basename } from "node:path";
import type { ParsedReleaseUpload } from "./http-payload.js";
import { ReleaseArtifactStore } from "./store.js";
import { RELEASE_CHANNELS, RELEASE_PROJECTS, type ReleaseArtifact, type ReleaseArtifactRepository, type ReleaseChannel, type ReleaseProject } from "./types.js";

const RETENTION = 10;
const PROJECT_ALIASES: Record<string, ReleaseProject> = {
  "neewer-home": "neewer-home", neewer_home: "neewer-home", neewerhome: "neewer-home", home: "neewer-home",
  "neewer-studio": "neewer-studio", neewer_studio: "neewer-studio", neewerstudio: "neewer-studio", studio: "neewer-studio",
  "neewer-flash": "neewer-flash", neewer_flash: "neewer-flash", neewerflash: "neewer-flash", flash: "neewer-flash",
  "neewer-teleprompter": "neewer-teleprompter", neewer_teleprompter: "neewer-teleprompter", neewerteleprompter: "neewer-teleprompter", teleprompter: "neewer-teleprompter",
  "neewer-mic": "neewer-mic", neewer_mic: "neewer-mic", neewermic: "neewer-mic", mic: "neewer-mic",
};
const CHANNEL_ALIASES: Record<string, ReleaseChannel> = {
  android: "android", "android-release": "android", android_release: "android",
  "ios-test": "ios-test", ios_test: "ios-test", test: "ios-test", "ios-testing": "ios-test",
  "ios-release": "ios-release", ios_release: "ios-release", release: "ios-release", "ios-prerelease": "ios-release", "ios-pre-release": "ios-release",
};

export class ReleaseArtifactValidationError extends Error { constructor(message: string) { super(message); this.name = "ReleaseArtifactValidationError"; } }
export class ReleaseArtifactNotFoundError extends Error { constructor(id: string) { super(`release artifact '${id}' was not found`); this.name = "ReleaseArtifactNotFoundError"; } }

export function normalizeProject(value: string | undefined): ReleaseProject | undefined {
  return value ? PROJECT_ALIASES[value.trim().toLowerCase()] : undefined;
}
export function normalizeChannel(value: string | undefined): ReleaseChannel | undefined {
  return value ? CHANNEL_ALIASES[value.trim().toLowerCase()] : undefined;
}
function channel(value: ReleaseChannel) { return RELEASE_CHANNELS.find(item => item.id === value)!; }
function project(value: ReleaseProject) { return RELEASE_PROJECTS.find(item => item.id === value)!; }
function text(value: string | undefined, max: number, field: string): string | undefined {
  const trimmed = value?.trim();
  if (!trimmed) return undefined;
  if (trimmed.length > max || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(trimmed)) throw new ReleaseArtifactValidationError(`${field} is invalid or too long`);
  return trimmed;
}

export class ReleaseArtifactService {
  constructor(private readonly repository: ReleaseArtifactRepository, private readonly store: ReleaseArtifactStore) {}

  async initialize(): Promise<void> { await this.store.initialize(); }

  async publish(upload: ParsedReleaseUpload, uploadedBy: string, fields: Record<string, string>): Promise<{ artifact: ReleaseArtifact; duplicate: boolean }> {
    try {
      const projectId = normalizeProject(fields.project);
      const channelId = normalizeChannel(fields.channel);
      if (!projectId) throw new ReleaseArtifactValidationError("project must be one of neewer-home, neewer-studio, neewer-flash, neewer-teleprompter or neewer-mic");
      if (!channelId) throw new ReleaseArtifactValidationError("channel must be android, ios-test or ios-release");
      const target = channel(channelId);
      const extension = upload.fileName.split(".").pop()?.toLowerCase();
      if (extension !== target.extension) throw new ReleaseArtifactValidationError(`${target.name} only accepts ${target.extension.toUpperCase()}`);
      const duplicate = await this.repository.findByChecksum(projectId, channelId, upload.sha256);
      if (duplicate) {
        await this.store.removeTemp(upload.filePath);
        return { artifact: duplicate, duplicate: true };
      }
      const id = `rel_${randomUUID().replaceAll("-", "")}`;
      await this.store.publish(upload, id);
      const artifact: ReleaseArtifact = {
        id, project: projectId, projectName: project(projectId).name,
        channel: channelId, channelName: target.name, platform: target.platform,
        fileName: basename(upload.fileName), size: upload.size, sha256: upload.sha256,
        ...(text(fields.version, 200, "version") ? { version: text(fields.version, 200, "version") } : {}),
        ...(text(fields.build, 200, "build") ? { build: text(fields.build, 200, "build") } : {}),
        ...(text(fields.package_name, 300, "package_name") ? { packageName: text(fields.package_name, 300, "package_name") } : {}),
        ...(text(fields.bundle_id, 300, "bundle_id") ? { bundleId: text(fields.bundle_id, 300, "bundle_id") } : {}),
        ...(text(fields.release_notes ?? fields.change_log ?? fields.update_description, 4000, "release_notes") ? { releaseNotes: text(fields.release_notes ?? fields.change_log ?? fields.update_description, 4000, "release_notes") } : {}),
        uploadedBy: uploadedBy || "release-api", uploadedAt: new Date().toISOString(),
      };
      try { await this.repository.save(artifact); }
      catch (error) { await this.store.remove(id); throw error; }
      await this.cleanup(projectId, channelId);
      return { artifact, duplicate: false };
    } catch (error) {
      await this.store.removeTemp(upload.filePath).catch(() => undefined);
      throw error;
    }
  }

  async list(projectValue?: string, channelValue?: string): Promise<ReleaseArtifact[]> {
    const projectId = projectValue ? normalizeProject(projectValue) : undefined;
    const channelId = channelValue ? normalizeChannel(channelValue) : undefined;
    if (projectValue && !projectId) throw new ReleaseArtifactValidationError("project is invalid");
    if (channelValue && !channelId) throw new ReleaseArtifactValidationError("channel is invalid");
    return this.repository.list(projectId, channelId);
  }

  async latest(projectValue?: string, channelValue?: string): Promise<ReleaseArtifact> {
    const value = (await this.list(projectValue, channelValue))[0];
    if (!value) throw new ReleaseArtifactNotFoundError("latest");
    return value;
  }

  async get(id: string): Promise<ReleaseArtifact> {
    const value = await this.repository.find(id);
    if (!value) throw new ReleaseArtifactNotFoundError(id);
    return value;
  }

  async open(id: string): Promise<{ artifact: ReleaseArtifact; stream: NodeJS.ReadableStream; size: number }> {
    const artifact = await this.get(id);
    const stream = this.store.open(id);
    const result = await new Promise<{ size: number }>((resolve, reject) => {
      stream.once("error", reject);
      stream.once("open", async () => {
        try { resolve({ size: (await stat(this.store.pathFor(id))).size }); } catch (error) { reject(error); }
      });
    });
    return { artifact, stream, size: result.size };
  }

  private async cleanup(project: ReleaseProject, channelId: ReleaseChannel): Promise<void> {
    const items = await this.repository.list(project, channelId);
    for (const item of items.slice(RETENTION)) {
      await this.store.remove(item.id).catch(() => undefined);
      await this.repository.delete(item.id);
    }
  }
}
