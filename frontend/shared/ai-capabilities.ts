import type { AiCapabilityView } from "../../src/ai-settings/types.js";
import { requestJson } from "./api.js";
import { PLATFORM_NAMESPACE } from "../../src/branding.js";

export const AI_CAPABILITIES_CHANGED = `${PLATFORM_NAMESPACE}.ai-capabilities.changed`;
export const aiCapabilitiesApi = {
  list: (signal?: AbortSignal) => requestJson<{ capabilities: AiCapabilityView[] }>("/api/v1/ai-capabilities", { signal }),
  update: (id: string, enabled: boolean, revision: number, prompt?: string) => requestJson<AiCapabilityView>(`/api/v1/ai-capabilities/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify({ enabled, revision, ...(prompt !== undefined ? { prompt } : {}) }) }),
};
export function notifyAiCapabilitiesChanged() {
  window.dispatchEvent(new Event(AI_CAPABILITIES_CHANGED));
  try { localStorage.setItem(AI_CAPABILITIES_CHANGED, String(Date.now())); } catch { /* Same-tab updates still work without storage. */ }
}
