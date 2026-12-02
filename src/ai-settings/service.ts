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
    return this.definition(id).available() && (await this.repository.get(id)).enabled;
  }
  async list(): Promise<AiCapabilityView[]> {
    return Promise.all([...this.definitions.values()].map(async ({ available, ...definition }) => ({ ...definition, ...await this.repository.get(definition.id), available: available() })));
  }
  async update(id: string, input: unknown): Promise<AiCapabilityView> {
    const { available, ...definition } = this.definition(id);
    if (!input || typeof input !== "object" || Array.isArray(input)) throw new AiSettingsError("配置格式无效");
    const value = input as Record<string, unknown>;
    if (Object.keys(value).some(key => !["enabled", "revision"].includes(key)) || typeof value.enabled !== "boolean"
      || !Number.isSafeInteger(value.revision) || Number(value.revision) < 0) throw new AiSettingsError("配置格式无效");
    const saved = await this.repository.save(id, value.enabled, Number(value.revision));
    if (!saved) throw new AiSettingsError("配置已被其他窗口更新，请重新读取后再修改", 409);
    return { ...definition, ...saved, available: available() };
  }
}
