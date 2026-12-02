export interface AiCapabilitySetting { enabled: boolean; revision: number; prompt?: string }
export interface AiCapabilityView extends AiCapabilitySetting {
  id: string;
  name: string;
  description: string;
  category: string;
  supportsPrompt?: boolean;
  available: boolean;
}
export interface AiCapabilityDefinition {
  id: string;
  name: string;
  description: string;
  category: string;
  supportsPrompt?: boolean;
  available(): boolean;
}
