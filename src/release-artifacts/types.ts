export const RELEASE_PROJECTS = [
  { id: "neewer-home", name: "Neewer Home" },
  { id: "neewer-studio", name: "Neewer Studio" },
  { id: "neewer-flash", name: "Neewer Flash" },
  { id: "neewer-teleprompter", name: "Neewer Teleprompter" },
  { id: "neewer-mic", name: "Neewer Mic" },
] as const;

export const RELEASE_CHANNELS = [
  { id: "android", name: "Android", platform: "android", extension: "apk" },
  { id: "ios-test", name: "iOS 测试", platform: "ios", extension: "ipa" },
  { id: "ios-release", name: "iOS 预发布", platform: "ios", extension: "ipa" },
] as const;

export type ReleaseProject = typeof RELEASE_PROJECTS[number]["id"];
export type ReleaseChannel = typeof RELEASE_CHANNELS[number]["id"];

export interface ReleaseArtifact {
  id: string;
  project: ReleaseProject;
  projectName: string;
  channel: ReleaseChannel;
  channelName: string;
  platform: "android" | "ios";
  fileName: string;
  size: number;
  sha256: string;
  version?: string;
  build?: string;
  packageName?: string;
  bundleId?: string;
  releaseNotes?: string;
  uploadedBy: string;
  uploadedAt: string;
}

export interface ReleaseArtifactRepository {
  list(project?: ReleaseProject, channel?: ReleaseChannel): Promise<ReleaseArtifact[]>;
  find(id: string): Promise<ReleaseArtifact | undefined>;
  findByChecksum(project: ReleaseProject, channel: ReleaseChannel, sha256: string): Promise<ReleaseArtifact | undefined>;
  save(value: ReleaseArtifact): Promise<void>;
  delete(id: string): Promise<void>;
}
