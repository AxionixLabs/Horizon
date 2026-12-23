import { isDeepStrictEqual } from "node:util";
import { loadAiConfig, type AiConfig } from "../ai/config.js";
import type { AiProfile } from "../ai/types.js";
import { readAiService, readTicketTemplates, readProjectTemplates, readSystemPrompts, type IrisConfig, type IrisSnapshot } from "./iris-config.js";
import { defaultIrisPrompts } from "./iris-prompts.js";
import type { IrisRepository } from "./iris-repository.js";
import { AiSettingsError } from "./service.js";
import { IrisKey } from "./iris-key.js";

interface Project { id: string; name: string; status: string }

export class IrisSettingsService {
  constructor(private readonly repository: IrisRepository, private readonly config: AiConfig,
    private readonly projects: () => Promise<readonly Project[]>, private readonly vault?: IrisKey) {}

  private keySource(encrypted?: string): IrisSnapshot["keySource"] {
    return encrypted ? "custom" : this.config.apiKey ? "deployment" : "missing";
  }

  private currentKey(settings?: IrisConfig & { encryptedKey?: string }) {
    return settings && new URL(settings.ai_service.AI_BASE_URL).origin === new URL(this.config.baseUrl).origin
      ? settings.encryptedKey : undefined;
  }

  private inputKey(input: unknown, current?: string) {
    if (input === undefined || input === "") return current;
    if (input === null) return undefined;
    if (typeof input !== "string" || !/^[!-~]{1,4096}$/.test(input)) throw new AiSettingsError("请检查密钥格式。");
    if (!this.vault) throw new AiSettingsError("当前环境没有配置密钥加密服务。", 503);
    return this.vault.seal(input, new URL(this.config.baseUrl).origin);
  }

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
      const ticketTemplates = readTicketTemplates(raw.ticketTemplates);
      const templates = readProjectTemplates(raw.ai_project_prompt_templates);
      const address = new URL(service.AI_BASE_URL);
      if (address.origin !== new URL(defaults.AI_BASE_URL).origin) {
        if (!stored) throw new Error("服务地址必须与部署密钥所属的服务同源。");
        // A deployment changed providers. Keep project templates but use the new provider's defaults.
        return { ai_service: defaults, ai_system_prompts: prompts, ai_project_prompt_templates: templates, ticketTemplates };
      }
      service.AI_BASE_URL = address.href.replace(/\/+$/, "");
      service.AI_ENABLED = defaults.AI_ENABLED;
      service.AI_PROVIDER = defaults.AI_PROVIDER;
      return { ai_service: service, ai_system_prompts: prompts, ai_project_prompt_templates: templates, ticketTemplates };
    } catch (error) {
      throw new AiSettingsError(error instanceof Error ? error.message : "配置格式错误。");
    }
  }

  async read(): Promise<IrisSnapshot> {
    const row = await this.repository.read();
    return row ? { revision: row.revision, keySource: this.keySource(this.currentKey(row.settings)), ...this.parse(row.settings, true) }
      : { revision: 0, keySource: this.keySource(), ai_service: this.defaults(), ai_system_prompts: { ...defaultIrisPrompts }, ai_project_prompt_templates: {} };
  }

  async update(value: unknown): Promise<IrisSnapshot> {
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new AiSettingsError("配置格式错误。");
    const raw = value as Record<string, unknown>;
    const revision = raw.revision;
    if (typeof revision !== "number" || !Number.isSafeInteger(revision) || revision < 0) throw new AiSettingsError("配置版本无效。");
    const current = await this.repository.read();
    const settings = this.parse({ ...raw,
      ticketTemplates: raw.ticketTemplates === undefined ? current?.settings.ticketTemplates : raw.ticketTemplates,
      ai_system_prompts: raw.ai_system_prompts === undefined
        ? current?.settings.ai_system_prompts ?? defaultIrisPrompts : raw.ai_system_prompts });
    const encryptedKey = this.inputKey(raw.apiKey, this.currentKey(current?.settings));
    let allowed: Set<string> | undefined;
    for (const [id, templates] of Object.entries(settings.ai_project_prompt_templates)) {
      if (!templates.length) {
        delete settings.ai_project_prompt_templates[id];
        continue;
      }
      if (isDeepStrictEqual(templates, current?.settings.ai_project_prompt_templates[id])) continue;
      allowed ??= new Set((await this.projects()).map(project => project.id));
      if (!allowed.has(id)) throw new AiSettingsError("模板对应的项目不存在，请刷新后重试。");
    }
    const row = await this.repository.save(revision, { ...settings, ...(encryptedKey ? { encryptedKey } : {}) });
    if (!row) throw new AiSettingsError("其他人已修改配置，请刷新后重新编辑。", 409);
    return { revision: row.revision, keySource: this.keySource(encryptedKey), ...settings };
  }

  async resolve(product: string | undefined, keys: (name: string) => Set<string>, draft?: unknown, debug = false) {
    const row = await this.repository.read();
    if (!row && !debug) return undefined;
    const snapshot = draft !== undefined ? this.parse(draft) : row ? this.parse(row.settings, true) : await this.read();
    const encrypted = this.inputKey((draft as Record<string, unknown> | undefined)?.apiKey, this.currentKey(row?.settings));
    if (encrypted && !this.vault) throw new AiSettingsError("提单密钥加密服务不可用。", 503);
    const apiKey = encrypted ? this.vault!.open(encrypted, new URL(this.config.baseUrl).origin) : undefined;
    const { model, baseUrl, apiStyle, reasoningEffort } = loadAiConfig({ ...snapshot.ai_service, AI_ENABLED: "false" });
    const profile: AiProfile = { model, baseUrl, apiStyle, reasoningEffort, ...(apiKey ? { apiKey } : {}) };
    const manualProfile: AiProfile = { model: this.config.model, baseUrl: this.config.baseUrl, apiStyle: this.config.apiStyle,
      reasoningEffort: this.config.reasoningEffort, ...(apiKey ? { apiKey } : {}) };
    let prompt: string | undefined;
    if (product && Object.keys(snapshot.ai_project_prompt_templates).length) {
      const names = keys(product);
      const matches = (await this.projects()).filter(project => project.status === "active"
        && [...keys(project.name)].some(name => names.has(name)));
      if (matches.length === 1) prompt = snapshot.ai_project_prompt_templates[matches[0]!.id]?.[0]?.prompt;
    }
    return { profile, manualProfile, ticketTemplates: snapshot.ticketTemplates, prompt, instructions: snapshot.ai_system_prompts, revision: row?.revision ?? 0 };
  }
}
