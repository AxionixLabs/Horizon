import type { DomainEvent, EventType } from "./types.js";

export type EventHandler = (event: DomainEvent) => Promise<void> | void;

export class EventBus {
  private readonly handlers = new Map<EventType | "*", Set<EventHandler>>();

  subscribe(type: EventType | "*", handler: EventHandler): () => void {
    const handlers = this.handlers.get(type) ?? new Set<EventHandler>();
    handlers.add(handler);
    this.handlers.set(type, handlers);
    return () => handlers.delete(handler);
  }

  async publish(event: DomainEvent): Promise<void> {
    const handlers = new Set([
      ...(this.handlers.get("*") ?? []),
      ...(this.handlers.get(event.type) ?? []),
    ]);
    await Promise.all([...handlers].map(async (handler) => handler(event)));
  }
}
