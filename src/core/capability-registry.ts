export type CapabilityAccess = "read" | "action";

export type JsonSchema = Record<string, unknown>;

export interface CapabilityInvocationContext {
  signal?: AbortSignal;
}

export interface CapabilityDefinition {
  name: string;
  description: string;
  access: CapabilityAccess;
  inputSchema: JsonSchema;
  execute(input: unknown, context?: CapabilityInvocationContext): Promise<unknown> | unknown;
}

export type CapabilityDescriptor = Omit<CapabilityDefinition, "execute">;

export class CapabilityRegistry {
  private readonly definitions = new Map<string, CapabilityDefinition>();

  register(definition: CapabilityDefinition): () => void {
    if (this.definitions.has(definition.name)) {
      throw new Error(`capability '${definition.name}' is already registered`);
    }
    this.definitions.set(definition.name, definition);
    return () => this.definitions.delete(definition.name);
  }

  list(): CapabilityDescriptor[] {
    return [...this.definitions.values()].map(({ execute: _execute, ...descriptor }) => descriptor);
  }

  async invoke(name: string, input: unknown, context?: CapabilityInvocationContext): Promise<unknown> {
    const definition = this.definitions.get(name);
    if (!definition) throw new Error(`capability '${name}' is not registered`);
    return definition.execute(input, context);
  }
}
