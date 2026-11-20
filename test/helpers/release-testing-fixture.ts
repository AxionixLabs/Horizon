import type { InMemoryReleaseTestingRepository } from "../../src/release-testing/repository.js";
import type { SoftwareTarget } from "../../src/release-testing/types.js";

export const RELEASE_TEST_TARGETS: SoftwareTarget[] = [
  { id: "app-neewer-home-android", name: "Neewer Home", kind: "app", platform: "android", enabled: true },
  { id: "app-neewer-home-ios", name: "Neewer Home", kind: "app", platform: "ios", enabled: true },
  { id: "app-neewer-studio-android", name: "Neewer Studio", kind: "app", platform: "android", enabled: true },
  { id: "app-neewer-studio-ios", name: "Neewer Studio", kind: "app", platform: "ios", enabled: true },
  { id: "app-ncc-android", name: "NCC", kind: "app", platform: "android", enabled: true },
];

export async function seedReleaseTargets(repository: InMemoryReleaseTestingRepository): Promise<void> {
  await repository.saveTargets(RELEASE_TEST_TARGETS);
}
