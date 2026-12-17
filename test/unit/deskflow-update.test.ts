import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { loadDeskflowUpdateConfig } from "../../src/deskflow-update/config.js";
import { checkDeskflowUpdate, InvalidDeskflowManifest, InvalidDeskflowVersion, parseDeskflowManifest,
  parseDeskflowReleaseMetadata } from "../../src/deskflow-update/manifest.js";

const manifest = {
  latestVersion: "0.10.0",
  downloadUrl: "http://server.example/downloads/DeskFlow-0.10.0-win-x64.zip",
  sha256: "A".repeat(64),
  size: 526_053,
  releaseNotes: ["修复已知问题", "优化手机工具"],
};

describe("DeskFlow update manifest", () => {
  it("allows an intranet directory, a pause or a stable pin with a trusted digest", () => {
    const baseUrl = "http://192.168.2.83/iris/releases/";
    const publicBaseUrl = "http://192.168.2.82/iris/releases/";
    assert.deepEqual(loadDeskflowUpdateConfig({}), { baseUrl, publicBaseUrl, target: "latest" });
    assert.deepEqual(loadDeskflowUpdateConfig({ IRIS_UPDATE_TARGET: "paused" }), { baseUrl, publicBaseUrl, target: "paused" });
    for (const value of ["file:///tmp", "http://test:secret@host", "http://host/?url=1", "http://host/#fragment"]) {
      assert.throws(() => loadDeskflowUpdateConfig({ IRIS_RELEASE_BASE_URL: value }));
      assert.throws(() => loadDeskflowUpdateConfig({ IRIS_PUBLIC_RELEASE_BASE_URL: value }));
    }
    assert.throws(() => loadDeskflowUpdateConfig({ IRIS_UPDATE_TARGET: "v0.2.6" }));
    assert.throws(() => loadDeskflowUpdateConfig({ IRIS_UPDATE_TARGET: "v0.2.6-debug" }));
    assert.throws(() => loadDeskflowUpdateConfig({ IRIS_UPDATE_METADATA_SHA256: "a".repeat(64) }));
  });

  it("validates release metadata and compares complete semantic versions", () => {
    const parsed = parseDeskflowManifest(manifest);
    assert.equal(parsed.sha256, "a".repeat(64));
    assert.deepEqual(checkDeskflowUpdate("0.9.0", parsed), { updateAvailable: true, ...parsed });
    assert.deepEqual(checkDeskflowUpdate("0.10.0", parsed), { updateAvailable: false, latestVersion: "0.10.0" });
    assert.deepEqual(checkDeskflowUpdate("0.11.0", parsed), { updateAvailable: false, latestVersion: "0.10.0" });
    assert.throws(() => checkDeskflowUpdate("0.9", parsed), InvalidDeskflowVersion);
  });

  it("rejects malformed, unsafe or ambiguous release metadata", () => {
    const invalid = [
      undefined, [], { ...manifest, extra: true }, { ...manifest, latestVersion: "v0.10.0" },
      { ...manifest, downloadUrl: "relative.zip" }, { ...manifest, downloadUrl: "file:///release.zip" },
      { ...manifest, downloadUrl: "https://user:pass@server.example/release.zip" }, { ...manifest, sha256: "abc" },
      { ...manifest, size: 0 }, { ...manifest, releaseNotes: "note" }, { ...manifest, releaseNotes: ["bad\nline"] },
    ];
    for (const value of invalid) assert.throws(() => parseDeskflowManifest(value), InvalidDeskflowManifest);
  });

  it("accepts the published Version.json shape but keeps only the client contract", () => {
    assert.deepEqual(parseDeskflowReleaseMetadata({ updateAvailable: true, latestVersion: "0.2.1",
      downloadUrl: "DeskFlow-0.2.1-win-x64.zip", sha256: "a".repeat(64), size: 527_830,
      mandatory: false, releaseNotes: [] }), { latestVersion: "0.2.1", assetName: "DeskFlow-0.2.1-win-x64.zip",
      sha256: "a".repeat(64), size: 527_830, mandatory: false, releaseNotes: [] });
    assert.throws(() => parseDeskflowReleaseMetadata({ ...manifest, downloadUrl: "../private.zip" }), InvalidDeskflowManifest);
  });

  it("accepts the optional installer filename published with DeskFlow 0.2.4", () => {
    assert.deepEqual(parseDeskflowReleaseMetadata({ updateAvailable: true, latestVersion: "0.2.4",
      installerFileName: "DeskFlow-588ca3-0.2.4.exe", downloadUrl: "DeskFlow-961713-0.2.4.zip",
      sha256: "a".repeat(64), size: 603_703, mandatory: false, releaseNotes: ["修复已知问题"] }),
    { latestVersion: "0.2.4", assetName: "DeskFlow-961713-0.2.4.zip", sha256: "a".repeat(64),
      size: 603_703, mandatory: false, releaseNotes: ["修复已知问题"] });
  });

  it("rejects invalid installer filenames and unknown release metadata fields", () => {
    const metadata = { ...manifest, downloadUrl: "DeskFlow-0.10.0.zip" };
    for (const installerFileName of [null, 123, true, "", "../setup.exe", "folder/setup.exe", "folder\\setup.exe",
      "https://server.example/setup.exe", "setup.exe?token=secret", "setup.zip", "setup\n.exe", "a".repeat(256) + ".exe"]) {
      assert.throws(() => parseDeskflowReleaseMetadata({ ...metadata, installerFileName }), InvalidDeskflowManifest);
    }
    assert.throws(() => parseDeskflowReleaseMetadata({ ...metadata, extra: true }), InvalidDeskflowManifest);
  });
});
