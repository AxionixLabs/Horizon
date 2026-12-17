import { parseDeskflowReleaseMetadata } from "../../../src/deskflow-update/manifest.js";
import { initialAiService, readAiService, readProjectTemplates, type ProjectTemplates } from "./ai-settings.js";

export interface Scene { id: string; name: string; version: string; enabled: boolean }
export const initial = {
  analysis_endpoint_mode: "auto", submission_recording_radius_seconds: 15, submission_echo: true,
  ai_submission_hotkey: "ctrl+shift+b", ai_last_prompt_template_id: "default-mobile-bug",
  ai_prompt_templates: [{ id: "default-mobile-bug", name: "通用缺陷",
    prompt: "根据截图与日志整理缺陷标题、复现步骤、预期结果和实际结果。信息不足时标为待确认，不推测缺失的操作。" }],
  ai_service: initialAiService,
  ai_project_prompt_templates: {} as ProjectTemplates,
  theme: "dark", scene_theme: "none",
  startup_enabled: false, separate_screen_mode: true, default_start_tab: "device",
  clipboard_history_limit: 100, screenshot_output_dir: "",
  scenes: [
    ["classic", "经典", "4.0.0"], ["coast", "海岛", "4.0.0"], ["firefly-forest", "萤火之森", "1.0.0"],
    ["ink", "墨隐", "1.13.0"], ["kitty", "大橘为重", "1.5.3"], ["lotus", "莲", "1.0.0"],
    ["pets", "萌宠出没", "1.2.0"], ["siamese-cat", "暹罗猫", "1.0.0"], ["workbench", "工作台", "1.0.0"],
  ].map(([id, name, version]) => ({ id, name, version, enabled: true })) as Scene[],
};
export type Config = typeof initial;

// Never retain unknown client fields, including connection details or credentials.
export function importSettings(base: Config, value: unknown): Config {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw Error("请选择 Iris 配置文件。");
  const raw = value as Record<string, unknown>;
  const next = { ...base };
  let matched = false;
  for (const key of Object.keys(initial) as (keyof Config)[]) {
    if (key === "scenes" || !Object.hasOwn(raw, key)) continue;
    matched = true;
    const field = raw[key];
    if (key === "ai_service") {
      next.ai_service = readAiService(field, base.ai_service);
    } else if (key === "ai_project_prompt_templates") {
      next.ai_project_prompt_templates = { ...base.ai_project_prompt_templates, ...readProjectTemplates(field) };
    } else if (key === "ai_prompt_templates") {
      if (!Array.isArray(field) || !field.length || field.length > 20) throw Error("模板数量应为 1 到 20 个。");
      const ids = new Set<string>();
      next.ai_prompt_templates = field.map((item: unknown) => {
        const { id, name, prompt } = (item ?? {}) as Record<string, unknown>;
        if (typeof id !== "string" || !/^[A-Za-z0-9._-]{1,64}$/.test(id) || ids.has(id.toLowerCase())
          || typeof name !== "string" || typeof prompt !== "string") throw Error("模板格式错误或 ID 重复。");
        ids.add(id.toLowerCase());
        return { id, name, prompt };
      });
      if (!Object.hasOwn(raw, "ai_last_prompt_template_id")) next.ai_last_prompt_template_id = next.ai_prompt_templates[0]!.id;
    } else {
      if (typeof field !== typeof initial[key]) throw Error("字段类型错误：" + key);
      Object.assign(next, { [key]: field });
    }
  }
  if (!matched) throw Error("文件中没有可管理的 Iris 配置。");
  if (!["dark", "light"].includes(next.theme) || !["device", "pc-desktop"].includes(next.default_start_tab))
    throw Error("明暗模式或启动工具无效。");
  validate(next);
  return next;
}

export function validate(c: Config) {
  readAiService(c.ai_service);
  readProjectTemplates(c.ai_project_prompt_templates);
  const templates = c.ai_prompt_templates;
  if (!templates.length || templates.length > 20 || templates.some(t => !t.name.trim() || !t.prompt.trim()
    || t.name.length > 80 || t.prompt.length > 12000) || !templates.some(t => t.id === c.ai_last_prompt_template_id))
    throw Error("请补全提单模板的名称、提示词和默认选择。");
  if (!/^(?:(?:ctrl|alt|shift|win)\+)+(?:[a-z0-9]|f(?:[1-9]|1[0-2]))$/i.test(c.ai_submission_hotkey)
    || new Set(c.ai_submission_hotkey.toLowerCase().split("+")).size !== c.ai_submission_hotkey.split("+").length)
    throw Error("请输入有效的提单快捷键，例如 Ctrl+Shift+B。");
  if (!Number.isInteger(c.clipboard_history_limit) || c.clipboard_history_limit < 10 || c.clipboard_history_limit > 500)
    throw Error("剪贴板历史条数须为 10 到 500 的整数。");
  if (c.scene_theme !== "none" && !c.scenes.some(s => s.id === c.scene_theme && s.enabled))
    throw Error("默认主题必须已启用。");
  if (!["auto", "local", "online"].includes(c.analysis_endpoint_mode) || ![5, 10, 15, 30].includes(c.submission_recording_radius_seconds))
    throw Error("请检查提单分析模式和录屏时长。");
}

const localOnlyFields = ["scenes", "analysis_endpoint_mode", "submission_recording_radius_seconds",
  "submission_echo", "ai_submission_hotkey", "ai_last_prompt_template_id", "ai_prompt_templates"] as const;

export function exportSettings(config: Config) {
  const fields = Object.keys(initial) as (keyof Config)[];
  const omitted: readonly (keyof Config)[] = localOnlyFields;
  return Object.fromEntries(fields.filter(key => !omitted.includes(key)).map(key => [key, config[key]]));
}

export function restoreSettings(value: unknown): Config {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw Error("本地配置格式无效。");
  const raw = value as Partial<Config>;
  const base = { ...initial, scenes: raw.scenes ?? initial.scenes };
  return importSettings(base, raw);
}

export function readScene(value: unknown): Scene {
  const data = value as Partial<Scene> & { format?: unknown; schemaVersion?: unknown };
  if (data?.format !== "iris-theme" || data.schemaVersion !== 5 || typeof data.id !== "string"
    || !/^[a-z0-9][a-z0-9_-]{0,63}$/.test(data.id) || data.id === "none" || typeof data.name !== "string"
    || !data.name.trim() || data.name.length > 80 || typeof data.version !== "string" || !/^\d+\.\d+\.\d+$/.test(data.version))
    throw Error("请选择 Iris v5 主题目录中的 theme.json。");
  return { id: data.id, name: data.name.trim(), version: data.version, enabled: true };
}

async function sha256(blob: Blob) {
  const bytes = await crypto.subtle.digest("SHA-256", await blob.arrayBuffer());
  return Array.from(new Uint8Array(bytes), n => n.toString(16).padStart(2, "0")).join("");
}

export async function verifyRelease(manifest: File, zip: File) {
  if (!crypto.subtle) throw Error("请在 localhost 或 HTTPS 下校验更新包。");
  if (manifest.size > 65536) throw Error("清单不能超过 64 KiB。");
  const raw = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(await manifest.arrayBuffer());
  const value: unknown = JSON.parse(raw);
  const meta = parseDeskflowReleaseMetadata(value, false);
  if (!/^\d+\.\d+\.\d+$/.test(meta.latestVersion) || !meta.releaseNotes?.length || meta.mandatory === undefined
    || (value as { updateAvailable?: unknown }).updateAvailable !== true) throw Error("请使用正式发布的七字段 Version.json。");
  if (meta.assetName !== zip.name || meta.size !== zip.size) throw Error("ZIP 文件名或大小与清单不符。");
  if (await sha256(zip) !== meta.sha256) throw Error("ZIP 的 SHA-256 与清单不符。");
  return { ...meta, metadataSha256: await sha256(manifest), manifest, zip };
}
export type Release = Awaited<ReturnType<typeof verifyRelease>>;
export function pointer(release?: Release) {
  return release ? { enabled: true, version: release.latestVersion, manifest: release.latestVersion + "/Version.json",
    metadataSha256: release.metadataSha256 } : { enabled: false };
}

export function download(name: string, value: unknown) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(value instanceof Blob ? value : new Blob([JSON.stringify(value, null, 2)], { type: "application/json" }));
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 30000);
}
