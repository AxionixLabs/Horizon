import type { AiSettingsRepository } from "./repository.js";
import type { AiCapabilityDefinition, AiCapabilityView } from "./types.js";

export class AiSettingsError extends Error {
  constructor(message: string, readonly status = 400) { super(message); }
}
/** Only wired capabilities appear in settings. Enabling one never invokes a model or a business action. */
export class AiSettingsService {
  private readonly definitions = new Map<string, AiCapabilityDefinition>();
  constructor(private readonly repository: AiSettingsRepository, definitions: readonly AiCapabilityDefinition[]) {
    for (const definition of definitions) {
      if (!/^[a-z][a-z0-9.-]{0,79}$/.test(definition.id) || this.definitions.has(definition.id)) throw new Error("Invalid AI capability registration");
      this.definitions.set(definition.id, definition);
    }
  }
  private definition(id: string) {
    const definition = this.definitions.get(id);
    if (!definition) throw new AiSettingsError("该 AI 能力尚未接入", 404);
    return definition;
  }
  async isEnabled(id: string) {
    const definition = this.definition(id);
    if (!definition.available()) return false;
    const setting = await this.repository.get(id);
    return setting.enabled && (!definition.supportsPrompt || Boolean(setting.prompt?.trim()));
  }
  async writingPrompt(id: string) { this.definition(id); return (await this.repository.get(id)).prompt ?? ""; }
  async list(): Promise<AiCapabilityView[]> {
    return Promise.all([...this.definitions.values()].map(async ({ available, ...definition }) => ({ ...definition, ...await this.repository.get(definition.id), available: available() })));
  }
  async update(id: string, input: unknown): Promise<AiCapabilityView> {
    const { available, ...definition } = this.definition(id);
    if (!input || typeof input !== "object" || Array.isArray(input)) throw new AiSettingsError("配置格式无效");
    const value = input as Record<string, unknown>;
    if (Object.keys(value).some(key => !["enabled", "revision", "prompt"].includes(key)) || typeof value.enabled !== "boolean"
      || !Number.isSafeInteger(value.revision) || Number(value.revision) < 0) throw new AiSettingsError("配置格式无效");
    if (value.prompt !== undefined && (!definition.supportsPrompt || typeof value.prompt !== "string" || value.prompt.length > 8000)) throw new AiSettingsError("提示词最多 8000 字，仅支持可配置提示词的能力");
    const prompt = typeof value.prompt === "string" ? value.prompt.trim() : undefined;
    if (definition.supportsPrompt && value.enabled && !(prompt ?? (await this.repository.get(id)).prompt)?.trim()) throw new AiSettingsError("请先填写起草提示词，再开启能力");
    const saved = await this.repository.save(id, value.enabled, Number(value.revision), prompt);
    if (!saved) throw new AiSettingsError("配置已被其他窗口更新，请重新读取后再修改", 409);
    return { ...definition, ...saved, available: available() };
  }
}
