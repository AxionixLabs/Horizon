import { loadAiConfig, type AiConfig } from "../ai/config.js";
import type { AiProfile } from "../ai/types.js";
import { readAiService, readProjectTemplates, readSystemPrompts, type IrisConfig, type IrisSnapshot } from "./iris-config.js";
import { defaultIrisPrompts } from "./iris-prompts.js";
import type { IrisRepository } from "./iris-repository.js";
import { AiSettingsError } from "./service.js";

interface Project { id: string; name: string; status: string }

export class IrisSettingsService {
  constructor(private readonly repository: IrisRepository, private readonly config: AiConfig,
    private readonly projects: () => Promise<readonly Project[]>) {}

  private defaults() {
    const { enabled, provider, baseUrl, model, reasoningEffort, apiStyle } = this.config;
    return { AI_ENABLED: enabled, AI_PROVIDER: provider, AI_BASE_URL: baseUrl, AI_MODEL: model,
      AI_REASONING_EFFORT: reasoningEffort ?? "", AI_API_STYLE: apiStyle };
  }

  private parse(value: unknown, stored = false): IrisConfig {
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new AiSettingsError("配置格式错误。");
    const raw = value as Record<string, unknown>;
    const defaults = this.defaults();
    try {
      const service = readAiService(raw.ai_service, defaults);
      const prompts = stored && raw.ai_system_prompts === undefined ? { ...defaultIrisPrompts }
        : readSystemPrompts(raw.ai_system_prompts);
      const templates = readProjectTemplates(raw.ai_project_prompt_templates);
      const address = new URL(service.AI_BASE_URL);
      if (address.origin !== new URL(defaults.AI_BASE_URL).origin) {
        if (!stored) throw new Error("服务地址必须与部署密钥所属的服务同源。");
        // A deployment changed providers. Keep project templates but use the new provider's defaults.
        return { ai_service: defaults, ai_system_prompts: prompts, ai_project_prompt_templates: templates };
      }
      service.AI_BASE_URL = address.href.replace(/\/+$/, "");
      service.AI_ENABLED = defaults.AI_ENABLED;
      service.AI_PROVIDER = defaults.AI_PROVIDER;
      return { ai_service: service, ai_system_prompts: prompts, ai_project_prompt_templates: templates };
    } catch (error) {
      throw new AiSettingsError(error instanceof Error ? error.message : "配置格式错误。");
    }
  }

  async read(): Promise<IrisSnapshot> {
    const row = await this.repository.read();
    return row ? { revision: row.revision, ...this.parse(row.settings, true) }
      : { revision: 0, ai_service: this.defaults(), ai_system_prompts: { ...defaultIrisPrompts }, ai_project_prompt_templates: {} };
  }

  async update(value: unknown): Promise<IrisSnapshot> {
    const settings = this.parse(value);
    const revision = (value as Record<string, unknown>).revision;
    if (typeof revision !== "number" || !Number.isSafeInteger(revision) || revision < 0) throw new AiSettingsError("配置版本无效。");
    const projects = await this.projects();
    const allowed = new Set(projects.map(project => project.id));
    for (const [id, templates] of Object.entries(settings.ai_project_prompt_templates)) {
      if (!templates.length) delete settings.ai_project_prompt_templates[id];
      else if (!allowed.has(id)) throw new AiSettingsError("模板对应的项目不存在，请刷新后重试。");
    }
    const row = await this.repository.save(revision, settings);
    if (!row) throw new AiSettingsError("其他人已修改配置，请刷新后重新编辑。", 409);
    return { revision: row.revision, ...settings };
  }

  async resolve(product: string | undefined, keys: (name: string) => Set<string>) {
    const snapshot = await this.read();
    if (!snapshot.revision) return undefined;
    const { model, baseUrl, apiStyle, reasoningEffort } = loadAiConfig({ ...snapshot.ai_service, AI_ENABLED: "false" });
    const profile: AiProfile = { model, baseUrl, apiStyle, reasoningEffort };
    let prompt: string | undefined;
    if (product && Object.keys(snapshot.ai_project_prompt_templates).length) {
      const names = keys(product);
      const matches = (await this.projects()).filter(project => project.status === "active"
        && [...keys(project.name)].some(name => names.has(name)));
      if (matches.length === 1) prompt = snapshot.ai_project_prompt_templates[matches[0]!.id]?.[0]?.prompt;
    }
    return { profile, prompt, instructions: snapshot.ai_system_prompts };
  }
}
