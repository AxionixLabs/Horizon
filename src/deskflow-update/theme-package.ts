import { unzipSync } from "fflate";

export interface Scene { id: string; name: string; version: string; enabled: boolean }

export function readScene(value: unknown): Scene {
  const data = value as Partial<Scene> & { format?: unknown; schemaVersion?: unknown };
  if (data?.format !== "iris-theme" || data.schemaVersion !== 5 || typeof data.id !== "string"
    || !/^[a-z0-9][a-z0-9_-]{0,63}$/.test(data.id) || /^(none|con|prn|aux|nul|com\d|lpt\d)$/.test(data.id) || typeof data.name !== "string"
    || !data.name.trim() || data.name.length > 80 || typeof data.version !== "string" || !/^\d+\.\d+\.\d+$/.test(data.version))
    throw Error("请选择 Iris v5 主题目录中的 theme.json。");
  return { id: data.id, name: data.name.trim(), version: data.version, enabled: true };
}

export function inspectTheme(bytes: Uint8Array) {
  if (bytes.length > 64 * 1024 * 1024) throw Error("主题包过大");
  const paths = new Set<string>();
  let total = 0;
  const files = unzipSync(bytes, {
    filter(entry) {
      const name = entry.name;
      total += entry.originalSize;
      if (paths.has(name) || paths.size >= 4096 || total > 256 * 1024 * 1024 ||
        name.startsWith("/") || /[:\\\x00]/.test(name) || name.split("/").includes("..")) throw Error("主题路径无效");
      paths.add(name);
      if (!["manifest.json", "compiled/theme.json", "theme.json"].includes(name)) return false;
      if (entry.originalSize > 1024 * 1024 || entry.size > 1024 * 1024) throw Error("主题清单过大");
      return true;
    },
  });
  const data = files["compiled/theme.json"] ?? files["theme.json"];
  if (!data || data.length > 1024 * 1024 || (files["compiled/theme.json"] && files["theme.json"])) throw Error("主题清单无效");
  const decoder = new TextDecoder("utf-8", { fatal: true });
  const raw = JSON.parse(decoder.decode(data));
  const scene = readScene(raw);
  if (files["manifest.json"]) {
    const manifest = JSON.parse(decoder.decode(files["manifest.json"]));
    if (manifest.format !== "iris-theme-bundle" || manifest.theme?.id !== scene.id || manifest.theme?.version !== scene.version)
      throw Error("主题包与内容不一致");
  }
  return { ...scene, description: typeof raw.description === "string" ? raw.description.slice(0, 500) : "", size: bytes.length };
}

export async function readThemePackage(file: File) {
  if (file.size > 64 * 1024 * 1024 || !/\.(iristheme|zip)$/i.test(file.name)) throw Error("主题包无效");
  return inspectTheme(new Uint8Array(await file.arrayBuffer()));
}
