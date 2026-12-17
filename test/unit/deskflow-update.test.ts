import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { loadDeskflowUpdateConfig } from "../../src/deskflow-update/config.js";
import { GitlabDeskflowReleaseSource } from "../../src/deskflow-update/gitlab-client.js";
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
  it("requires a complete private GitLab configuration", () => {
    const env = { DESKFLOW_GITLAB_BASE_URL: "http://gitlab.test", DESKFLOW_GITLAB_PROJECT: "toolbox/deskflow",
      DESKFLOW_GITLAB_TOKEN: "private-token", DESKFLOW_PUBLIC_BASE_URL: "http://relay.test" };
    assert.deepEqual(loadDeskflowUpdateConfig(env), { gitlabBaseUrl: "http://gitlab.test", projectPath: "toolbox/deskflow",
      token: "private-token", publicBaseUrl: "http://relay.test", timeoutMs: 30_000,
      iris: { repository: "AxionixLabs/Iris", mode: "latest" } });
    assert.throws(() => loadDeskflowUpdateConfig({ ...env, DESKFLOW_GITLAB_TOKEN: "" }), /require/);
    assert.throws(() => loadDeskflowUpdateConfig({ ...env, DESKFLOW_GITLAB_PROJECT: "deskflow" }), /namespaced/);
    assert.throws(() => loadDeskflowUpdateConfig({ ...env, DESKFLOW_PUBLIC_BASE_URL: "file:///tmp" }), /HTTP origin/);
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

  it("reads the highest semantic GitLab release and proxies only its declared ZIP", async () => {
    const config = { gitlabBaseUrl: "http://gitlab.test", projectPath: "toolbox/deskflow", token: "private-token",
      publicBaseUrl: "http://relay.test", timeoutMs: 5_000 };
    const project = "http://gitlab.test/api/v4/projects/toolbox%2Fdeskflow";
    const packageRoot = `${project}/packages/generic/deskflow/0.2.4`;
    const links = [{ name: "Version.json", url: `${packageRoot}/Version.json` },
      { name: "DeskFlow-961713-0.2.4.zip", url: `${packageRoot}/DeskFlow-961713-0.2.4.zip` },
      { name: "DeskFlow-588ca3-0.2.4.exe", url: `${packageRoot}/DeskFlow-588ca3-0.2.4.exe` }];
    const releases = [{ tag_name: "v0.2.3", upcoming_release: false, assets: { links: [] } },
      { tag_name: "v0.2.4", upcoming_release: false, assets: { links } }];
    const metadata = { updateAvailable: true, latestVersion: "0.2.4", installerFileName: "DeskFlow-588ca3-0.2.4.exe",
      downloadUrl: "DeskFlow-961713-0.2.4.zip",
      sha256: "b".repeat(64), size: 3, mandatory: false, releaseNotes: ["修复问题"] };
    const calls: Array<{ url: string; token?: string }> = [];
    const request: typeof fetch = async (input, init) => {
      const url = String(input);
      calls.push({ url, token: new Headers(init?.headers).get("private-token") ?? undefined });
      if (url.endsWith("/releases?per_page=20")) return Response.json(releases);
      if (url.endsWith("/releases/v0.2.4")) return Response.json(releases[1]);
      if (url.endsWith("/Version.json")) return Response.json(metadata);
      if (url.endsWith(".zip")) return new Response("zip", { headers: { "content-length": "3" } });
      return new Response(null, { status: 404 });
    };
    const source = new GitlabDeskflowReleaseSource(config, request);
    assert.deepEqual(await source.latest(), { latestVersion: "0.2.4",
      downloadUrl: "http://relay.test/deskflow/downloads/v0.2.4/DeskFlow-961713-0.2.4.zip",
      sha256: "b".repeat(64), size: 3, mandatory: false, releaseNotes: ["修复问题"] });
    const download = await source.download("v0.2.4", "DeskFlow-961713-0.2.4.zip");
    const chunks: Uint8Array[] = [];
    for await (const chunk of download.stream) chunks.push(chunk);
    assert.equal(Buffer.concat(chunks).toString(), "zip");
    assert(calls.every(call => call.token === "private-token"));
    await assert.rejects(source.download("v0.2.4", "../private.zip"), InvalidDeskflowManifest);
  });
});
