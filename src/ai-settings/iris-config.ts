import { loadAiConfig } from "../ai/config.js";
import { defaultIrisPrompts, maxPromptLength, type IrisPrompts } from "./iris-prompts.js";

export const initialAiService = {
  AI_ENABLED: true,
  AI_PROVIDER: "openai-compatible",
  AI_API_STYLE: "chat-completions",
  AI_BASE_URL: "https://api.deepseek.com",
  AI_MODEL: "deepseek-flash",
  AI_REASONING_EFFORT: "medium",
};

export type AiService = typeof initialAiService;
export const aiServiceLabels: Record<keyof AiService, string> = {
  AI_ENABLED: "启用 AI",
  AI_PROVIDER: "服务提供方",
  AI_API_STYLE: "接口协议",
  AI_BASE_URL: "服务地址",
  AI_MODEL: "模型",
  AI_REASONING_EFFORT: "推理强度",
};
export interface PromptTemplate { id: string; name: string; prompt: string }
export type ProjectTemplates = Record<string, PromptTemplate[]>;

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw Error("Iris AI 配置格式无效。");
  return value as Record<string, unknown>;
}

export function readAiService(value: unknown, base: AiService = initialAiService): AiService {
  const raw = record(value);
  const next = { ...base };
  for (const key of Object.keys(initialAiService) as (keyof AiService)[]) {
    if (!Object.hasOwn(raw, key)) continue;
    const field = raw[key];
    if (typeof field !== typeof initialAiService[key] || (typeof field === "string" && !field.trim()
      && key !== "AI_REASONING_EFFORT")) throw Error(`请检查「${aiServiceLabels[key]}」的配置值。`);
    Object.assign(next, { [key]: typeof field === "string" ? field.trim() : field });
  }
  try {
    loadAiConfig({ ...next, AI_ENABLED: String(next.AI_ENABLED), AI_API_KEY: "configured-separately" });
  } catch (error) {
    const field = error instanceof Error ? error.message.split(" ", 1)[0] : undefined;
    const label = field && Object.hasOwn(aiServiceLabels, field) ? aiServiceLabels[field as keyof AiService] : "AI 服务";
    throw Error(`请检查「${label}」的配置值。`);
  }
  return next;
}

export function readProjectTemplates(value: unknown): ProjectTemplates {
  return Object.fromEntries(Object.entries(record(value)).map(([projectId, templates]) => {
    if (!projectId.trim() || projectId.length > 128 || !Array.isArray(templates) || templates.length > 20)
      throw Error("项目模板格式无效，每个项目最多 20 条。");
    const ids = new Set<string>();
    return [projectId, templates.map((value: unknown) => {
      const { id, name, prompt } = record(value);
      if (typeof id !== "string" || !/^[A-Za-z0-9._-]{1,64}$/.test(id) || ids.has(id.toLowerCase())
        || typeof name !== "string" || !name.trim() || name.length > 80
        || typeof prompt !== "string" || !prompt.trim() || prompt.length > 12000)
        throw Error("请检查项目模板名称、提示词和重复 ID。");
      ids.add(id.toLowerCase());
      return { id, name, prompt };
    })];
  }));
}

export function readSystemPrompts(value: unknown): IrisPrompts {
  const input = record(value);
  const result = { ...defaultIrisPrompts };
  for (const key of Object.keys(result) as (keyof IrisPrompts)[]) {
    const prompt = input[key];
    if (typeof prompt !== "string" || !prompt.trim() || prompt.includes("\0") || prompt.length > maxPromptLength) {
      throw Error(`${key === "ai_one_click" ? "一键提单" : "人工分析"}提示词不能为空，最多 ${maxPromptLength} 字符。`);
    }
    result[key] = prompt;
  }
  return result;
}

export interface IrisConfig {
  ai_system_prompts: IrisPrompts;
  ai_service: AiService;
  ai_project_prompt_templates: ProjectTemplates;
}
export interface IrisSnapshot extends IrisConfig {
  revision: number;
  keySource?: "deployment" | "custom" | "missing";
}
export interface IrisView extends IrisSnapshot { writable: boolean }
