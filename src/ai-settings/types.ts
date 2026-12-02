export interface AiCapabilitySetting { enabled: boolean; revision: number }
export interface AiCapabilityView extends AiCapabilitySetting {
  id: string;
  name: string;
  description: string;
  category: string;
  available: boolean;
}
export interface AiCapabilityDefinition {
  id: string;
  name: string;
  description: string;
  category: string;
  available(): boolean;
}
