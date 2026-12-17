import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { lstat, mkdir, mkdtemp, readFile, readdir, rename, rm, rmdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { rcompare, valid } from "semver";
import { parseDeskflowReleaseMetadata } from "./manifest.js";
import type { DeskflowUpdateConfig } from "./config.js";

export class CatalogError extends Error {}

const digest = (bytes: Uint8Array | string) => createHash("sha256").update(bytes).digest("hex");
const versionName = (name: string) => /^\d+\.\d+\.\d+$/.test(name) && valid(name) === name;
const attachment = (name: string) => /^[\p{L}\p{N}][\p{L}\p{N}._ -]{0,140}\.(zip|7z|exe|msi|txt|png|jpe?g|webp)$/iu.test(name)
  && name.toLowerCase() !== "sha256sums.txt" && !/^(con|prn|aux|nul|com\d|lpt\d)\./i.test(name);

async function metadata(path: string) {
  const stat = await lstat(path);
  if (!stat.isFile() || stat.size > 65536) throw new CatalogError("版本清单格式无效。");
  return readFile(path);
}

function describe(version: string, bytes: Buffer) {
  const raw = JSON.parse(bytes.toString("utf8"));
  const data = parseDeskflowReleaseMetadata(raw, false);
  if (data.latestVersion !== version || !data.releaseNotes?.length || data.mandatory === undefined
    || !data.size || raw.updateAvailable !== true) throw new CatalogError("版本信息不完整。");
  return { version, releaseNotes: data.releaseNotes, mandatory: data.mandatory, packageName: data.assetName,
    size: data.size, sha256: data.sha256 };
}

export interface ReleaseRow extends ReturnType<typeof describe> {
  recommended: boolean;
  revision: string;
  files: { name: string; size: number }[];
}

async function fileDigest(path: string) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest("hex");
}

export class ReleaseCatalog {
  constructor(private readonly root: string, private readonly target: DeskflowUpdateConfig["target"]) {}

  private async snapshot(version: string) {
    if (!versionName(version)) throw new CatalogError("版本号无效。");
    const directory = join(this.root, version);
    if (!(await lstat(directory)).isDirectory()) throw new CatalogError("版本目录无效。");
    const bytes = await metadata(join(directory, "Version.json"));
    const info = describe(version, bytes);
    const latest = await metadata(join(this.root, "latest.json"));
    const pointer = JSON.parse(latest.toString("utf8"));
    const recommended = pointer.enabled === true && pointer.version === version;
    if (recommended && (pointer.manifest !== version + "/Version.json" || pointer.metadataSha256 !== digest(bytes))) {
      throw new CatalogError("推荐版本校验失败，请检查 latest.json。");
    }
    const entries = await readdir(directory, { withFileTypes: true });
    const files = [];
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (!entry.isFile() || (entry.name !== info.packageName && !attachment(entry.name))) continue;
      const stat = await lstat(join(directory, entry.name));
      if (!stat.isFile()) throw new CatalogError("附件类型无效。");
      files.push({ name: entry.name, size: stat.size, modified: stat.mtimeMs });
    }
    if (!files.some(file => file.name === info.packageName && file.size === info.size)) {
      throw new CatalogError("主更新包缺失或大小不符。");
    }
    const revision = digest(JSON.stringify([digest(bytes), digest(latest), files]));
    const row: ReleaseRow = { ...info, recommended, revision, files: files.map(({ name, size }) => ({ name, size })) };
    return { row, bytes, directory, latest, pointer };
  }

  async list() {
    const entries = await readdir(this.root, { withFileTypes: true });
    const versions = entries.filter(entry => entry.isDirectory() && versionName(entry.name)).map(entry => entry.name);
    const rows = [];
    for (const version of versions.sort(rcompare)) rows.push((await this.snapshot(version)).row);
    return rows;
  }

  async save(version: string, form: FormData) {
    const lock = join(this.root, ".horizon-lock");
    await mkdir(lock).catch(() => { throw new CatalogError("共享目录只读或正在更新，请稍后重试。"); });
    try {
      const { row, directory, bytes, latest, pointer } = await this.snapshot(version);
      if (form.get("revision") !== row.revision) throw new CatalogError("版本已变化，请刷新后重试。");
      const notes = form.get("notes");
      const mandatory = form.get("mandatory");
      if (typeof notes !== "string" || !["true", "false"].includes(String(mandatory))) throw new CatalogError("请填写更新信息。");
      const releaseNotes = notes.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
      const original = JSON.parse(bytes.toString("utf8"));
      const changed = JSON.stringify(row.releaseNotes) !== JSON.stringify(releaseNotes) || row.mandatory !== (mandatory === "true");
      if (changed && typeof this.target === "object" && this.target.version === version) {
        throw new CatalogError("此版本已固定清单哈希，请先解除版本固定。");
      }
      const manifest = changed ? Buffer.from(JSON.stringify({ ...original, releaseNotes, mandatory: mandatory === "true" }, null, 2)) : bytes;
      describe(version, manifest);
      const removed = new Set(form.getAll("remove").map(String));
      const uploads = form.getAll("file");
      const names = new Set((await readdir(directory)).map(name => name.toLowerCase()));
      for (const name of removed) {
        if (name === row.packageName || !row.files.some(file => file.name === name)) throw new CatalogError("无法删除主更新包或未知附件。");
      }
      for (const file of uploads) {
        if (typeof file === "string" || !file.size || !attachment(file.name) || names.has(file.name.toLowerCase())) {
          throw new CatalogError("请使用有效且未重复的附件名。");
        }
        names.add(file.name.toLowerCase());
      }
      const stage = await mkdtemp(join(this.root, ".horizon-"));
      const undo: (() => Promise<void>)[] = [];
      let cleanup = true;
      try {
        const sums = [];
        for (const file of row.files) {
          if (removed.has(file.name)) continue;
          const hash = await fileDigest(join(directory, file.name));
          if (file.name === row.packageName && hash !== row.sha256) throw new CatalogError("主更新包校验失败。");
          sums.push(hash + "  " + file.name);
        }
        const additions: string[] = [];
        for (const file of uploads) {
          if (typeof file === "string") continue;
          const data = Buffer.from(await file.arrayBuffer());
          await writeFile(join(stage, file.name), data, { flag: "wx" });
          sums.push(digest(data) + "  " + file.name);
          additions.push(file.name);
        }
        sums.push(digest(manifest) + "  Version.json");
        const sumsPath = join(directory, "SHA256SUMS.txt");
        const oldSums = await metadata(sumsPath).catch(error => {
          if (error.code !== "ENOENT") throw error;
          return undefined;
        });
        if ((await this.snapshot(version)).row.revision !== row.revision) throw new CatalogError("版本已变化，请刷新后重试。");
        async function move(from: string, to: string) {
          await rename(from, to);
          undo.push(() => rename(to, from));
        }
        async function replace(name: string, path: string, value: Buffer, previous?: Buffer) {
          const temp = join(stage, name);
          if (previous) await writeFile(temp + ".bak", previous);
          await writeFile(temp, value);
          await rename(temp, path);
          undo.push(() => previous ? rename(temp + ".bak", path) : rm(path));
        }
        for (const name of additions) await move(join(stage, name), join(directory, name));
        for (const name of removed) await move(join(directory, name), join(stage, name));
        await replace("SHA256SUMS.txt", sumsPath, Buffer.from(sums.join("\n") + "\n"), oldSums);
        if (changed) {
          await replace("Version.json", join(directory, "Version.json"), manifest, bytes);
          if (row.recommended) {
            const updated = Buffer.from(JSON.stringify({ ...pointer, metadataSha256: digest(manifest) }, null, 2));
            await replace("latest.json", join(this.root, "latest.json"), updated, latest);
          }
        }
        return (await this.snapshot(version)).row;
      } catch (error) {
        for (const rollback of undo.reverse()) await rollback().catch(() => { cleanup = false; });
        if (!cleanup) throw new CatalogError("回滚未完成，请检查共享目录中的暂存文件。");
        throw error;
      } finally {
        if (cleanup) await rm(stage, { recursive: true, force: true });
      }
    } finally {
      await rmdir(lock);
    }
  }
}
