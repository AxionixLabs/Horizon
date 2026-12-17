import { createHash } from "node:crypto";
import { lstat, mkdir, mkdtemp, readFile, readdir, rename, rm, rmdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { CatalogError } from "./catalog.js";
import { inspectTheme } from "./theme-package.js";

const labels = ".horizon-themes.json";
const fileName = (id: string, enabled: boolean) => (enabled ? "" : ".disabled-") + id + ".iristheme";
const hash = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");

export function themeIndex(items: Awaited<ReturnType<ThemeCatalog["list"]>>["items"]) {
  const themes = items.filter(item => item.enabled).map(({ id, name, description, version, size, sha256 }) => ({
    id, name, description, version, size, sha256, downloadUrl: "/iris/themes/" + id + ".iristheme",
  }));
  return JSON.stringify({ schemaVersion: 1, themes }, null, 2) + "\n";
}

async function readRegular(path: string, limit: number) {
  const info = await lstat(path);
  if (!info.isFile() || info.size > limit) throw new CatalogError("主题文件无效或过大。");
  return readFile(path);
}

export class ThemeCatalog {
  constructor(private readonly root: string) {}

  async list() {
    const names = (await readdir(this.root)).sort();
    const settings = names.includes(labels) ? await readRegular(join(this.root, labels), 1048576) : Buffer.from("{}");
    const overrides = JSON.parse(settings.toString("utf8"));
    const items = [];
    const ids = new Set<string>();
    const revision = createHash("sha256").update(settings);
    for (const name of names) {
      if (!/^(?:\.disabled-)?[a-z0-9][a-z0-9_-]*\.iristheme$/i.test(name)) continue;
      const bytes = await readRegular(join(this.root, name), 64 * 1024 * 1024);
      const theme = inspectTheme(bytes);
      const enabled = !name.startsWith(".disabled-");
      if (ids.has(theme.id) || name !== fileName(theme.id, enabled)) throw new CatalogError("主题文件名与 ID 不匹配或重复。");
      ids.add(theme.id);
      const sha256 = hash(bytes);
      revision.update(JSON.stringify([name, sha256]));
      const entry = Object.hasOwn(overrides, theme.id) ? overrides[theme.id] : undefined;
      items.push({ ...theme, enabled, sha256, name: String(entry?.name ?? theme.name),
        description: String(entry?.description ?? theme.description) });
    }
    return { items, revision: revision.digest("hex") };
  }

  async save(form: FormData) {
    const lock = join(this.root, ".horizon-lock");
    await mkdir(lock).catch(() => { throw new CatalogError("主题目录只读或正在更新，请稍后重试。"); });
    try {
      const current = await this.list();
      if (current.revision !== form.get("revision")) throw new CatalogError("主题已变化，请刷新后再操作。");
      const edits: unknown = JSON.parse(String(form.get("items")));
      if (!Array.isArray(edits)) throw new CatalogError("主题列表格式无效。");
      const previous = new Map(current.items.map(item => [item.id, item]));
      const next = new Map<string, { name: string; description: string; enabled: boolean; data?: Buffer }>();
      for (const item of edits) {
        if (!item || typeof item.id !== "string" || next.has(item.id) || typeof item.enabled !== "boolean"
          || typeof item.name !== "string" || !item.name.trim() || item.name.length > 80
          || typeof item.description !== "string" || item.description.length > 500) throw new CatalogError("请检查主题名称与说明。");
        const upload = form.get("file-" + item.id);
        let data: Buffer | undefined;
        if (upload !== null) {
          if (typeof upload === "string" || upload.size > 64 * 1024 * 1024) throw new CatalogError("主题包最大 64 MiB。");
          data = Buffer.from(await upload.arrayBuffer());
          if (inspectTheme(data).id !== item.id) throw new CatalogError("请上传相同 ID 的主题包。");
        } else if (!previous.has(item.id)) throw new CatalogError("新增主题需要上传主题包。");
        next.set(item.id, { name: item.name.trim(), description: item.description.trim(), enabled: item.enabled, data });
      }
      const removed = new Set(form.getAll("remove"));
      for (const id of previous.keys()) {
        if (next.has(id) === removed.has(id)) throw new CatalogError("请明确确认要删除的主题。");
      }
      const stage = await mkdtemp(join(this.root, ".themes-"));
      const undo: (() => Promise<void>)[] = [];
      let cleanup = true;
      async function move(from: string, to: string) {
        await rename(from, to);
        undo.push(() => rename(to, from));
      }
      try {
        const settings = Object.fromEntries([...next].map(([id, { name, description }]) => [id, { name, description }]));
        await writeFile(join(stage, labels), JSON.stringify(settings));
        for (const [id, item] of next) {
          if (item.data) await writeFile(join(stage, id), item.data);
        }
        if ((await this.list()).revision !== current.revision) throw new CatalogError("共享目录已变化，请刷新后再操作。");
        for (const [id, old] of previous) {
          const item = next.get(id);
          const source = join(this.root, fileName(id, old.enabled));
          if (!item || item.data) await move(source, join(stage, id + ".bak"));
          else if (old.enabled !== item.enabled) await move(source, join(this.root, fileName(id, item.enabled)));
        }
        for (const [id, item] of next) {
          if (item.data) await move(join(stage, id), join(this.root, fileName(id, item.enabled)));
        }
        if ((await readdir(this.root)).includes(labels)) await move(join(this.root, labels), join(stage, "labels.bak"));
        await move(join(stage, labels), join(this.root, labels));
        const result = await this.list();
        const index = join(stage, "index.json");
        await writeFile(index, themeIndex(result.items));
        await rename(index, join(this.root, "index.json"));
        return result;
      } catch (error) {
        for (const rollback of undo.reverse()) await rollback().catch(() => { cleanup = false; });
        if (!cleanup) throw new CatalogError("回滚未完成，请检查主题目录的暂存文件。");
        throw error;
      } finally {
        if (cleanup) await rm(stage, { recursive: true, force: true });
      }
    } finally {
      await rmdir(lock);
    }
  }
}
